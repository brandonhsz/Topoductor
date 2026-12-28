/// Bit `n` of a pressed-buttons mask is `NAMES[n]`.
pub const NAMES: [&str; 20] = [
    "a",
    "b",
    "x",
    "y",
    "up",
    "down",
    "left",
    "right",
    "lb",
    "rb",
    "lt",
    "rt",
    "ls",
    "rs",
    "view",
    "menu",
    "y1",
    "y2",
    "legion-left",
    "legion-right",
];

pub fn mask(name: &str) -> u32 {
    NAMES
        .iter()
        .position(|it| *it == name)
        .map_or(0, |bit| 1 << bit)
}

pub fn pressed(mask: u32) -> Vec<&'static str> {
    (0..NAMES.len())
        .filter(|bit| mask & (1 << bit) != 0)
        .map(|bit| NAMES[bit])
        .collect()
}
