// A number, not a time, so a list that names the last write its read came after stays the same data.
// Topo's Home makes no row writes of its own, so the count stays 0.
const accepted = 0
export const acceptedRowWrites = (): number => accepted
