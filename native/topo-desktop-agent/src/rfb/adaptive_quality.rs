//! Trades JPEG quality for latency the way RustDesk does: slow round trips lower it, smooth ones raise it.

use std::time::Duration;

// An update reaching the viewer and its next request coming back within this feels live.
const SMOOTH: Duration = Duration::from_millis(150);
const SLOW: Duration = Duration::from_millis(350);
const STALLED: Duration = Duration::from_millis(900);
// Text stays legible down to this level.
const FLOOR: u8 = 1;
const SMOOTH_ROUNDS_TO_RAISE: u32 = 6;

pub struct AdaptiveQuality {
    level: Option<u8>,
    ceiling: Option<u8>,
    smooth_rounds: u32,
}

impl AdaptiveQuality {
    pub const fn new() -> Self {
        Self {
            level: None,
            ceiling: None,
            smooth_rounds: 0,
        }
    }

    /// The level to encode with, never above what the client asked for.
    pub fn level(&mut self, requested: Option<u8>) -> Option<u8> {
        if requested != self.ceiling {
            self.ceiling = requested;
            self.level = requested;
            self.smooth_rounds = 0;
        }
        self.level
    }

    /// Feeds the time from writing an update until the viewer asked for the next one.
    pub fn observe(&mut self, round_trip: Duration) {
        let (Some(level), Some(ceiling)) = (self.level, self.ceiling) else {
            return;
        };
        if round_trip >= SLOW {
            let step = if round_trip >= STALLED { 2 } else { 1 };
            self.level = Some(level.saturating_sub(step).max(FLOOR.min(ceiling)));
            self.smooth_rounds = 0;
        } else if round_trip <= SMOOTH {
            self.smooth_rounds += 1;
            if self.smooth_rounds >= SMOOTH_ROUNDS_TO_RAISE && level < ceiling {
                self.level = Some(level + 1);
                self.smooth_rounds = 0;
            }
        } else {
            self.smooth_rounds = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FAST: Duration = Duration::from_millis(40);

    #[test]
    fn drops_on_slow_rounds_and_recovers_on_smooth_ones() {
        let mut quality = AdaptiveQuality::new();
        assert_eq!(quality.level(Some(8)), Some(8));
        quality.observe(Duration::from_millis(400));
        assert_eq!(quality.level(Some(8)), Some(7));
        quality.observe(Duration::from_secs(2));
        assert_eq!(quality.level(Some(8)), Some(5));
        for _ in 0..SMOOTH_ROUNDS_TO_RAISE {
            quality.observe(FAST);
        }
        assert_eq!(quality.level(Some(8)), Some(6));
    }

    #[test]
    fn stays_within_the_floor_and_the_requested_ceiling() {
        let mut quality = AdaptiveQuality::new();
        quality.level(Some(2));
        for _ in 0..5 {
            quality.observe(Duration::from_secs(2));
        }
        assert_eq!(quality.level(Some(2)), Some(FLOOR));
        for _ in 0..100 {
            quality.observe(FAST);
        }
        assert_eq!(quality.level(Some(2)), Some(2));
    }

    #[test]
    fn leaves_lossless_clients_alone() {
        let mut quality = AdaptiveQuality::new();
        quality.observe(Duration::from_secs(2));
        assert_eq!(quality.level(None), None);
    }
}
