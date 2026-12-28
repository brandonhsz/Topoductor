//! The Legion Go S's own HID channel, the only one that carries its back and Legion buttons.
//! Layout from Handheld Daemon (github.com/hhd-dev/hhd, legion_go/slim/const.py).

use super::buttons::mask;

const LAYOUT: [[&str; 8]; 3] = [
    [
        "legion-left",
        "legion-right",
        "ls",
        "rs",
        "up",
        "down",
        "left",
        "right",
    ],
    ["a", "b", "x", "y", "lb", "lt", "rb", "rt"],
    ["y1", "y2", "", "", "", "", "view", "menu"],
];

#[cfg(windows)]
pub fn is_button_channel(device_path: &str) -> bool {
    let path = device_path.to_ascii_lowercase();
    // E310 and E311 are its XInput and DirectInput modes.
    path.contains("vid_1a86&pid_e31") && path.contains("&mi_06")
}

/// `report` starts after the report ID.
pub fn pressed_mask(report: &[u8]) -> u32 {
    LAYOUT
        .iter()
        .zip(report)
        .flat_map(|(names, byte)| {
            names
                .iter()
                .enumerate()
                .filter(move |(bit, _)| byte & (1 << bit) != 0)
        })
        .fold(0, |pressed, (_, name)| pressed | mask(name))
}

#[cfg(test)]
mod tests {
    use super::super::buttons::pressed;
    use super::pressed_mask;

    #[test]
    fn reads_back_legion_and_ordinary_buttons() {
        assert_eq!(pressed(pressed_mask(&[0, 0, 0, 0x5f])), Vec::<&str>::new());
        assert_eq!(
            pressed(pressed_mask(&[0b11, 0b1000_1001, 0b1000_0011])),
            [
                "a",
                "y",
                "rt",
                "menu",
                "y1",
                "y2",
                "legion-left",
                "legion-right"
            ]
        );
    }
}
