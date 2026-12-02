// Team colors shared by the schedule view and the PDF export.
const PALETTE = [
  '#e57373', '#64b5f6', '#81c784', '#ffb74d', '#ba68c8', '#4dd0e1', '#f06292', '#aed581',
  '#7986cb', '#ffd54f', '#4db6ac', '#a1887f', '#ff8a65', '#90a4ae', '#dce775', '#9575cd',
  '#4fc3f7', '#e0e0e0', '#c5e1a5', '#f48fb1',
];

export function teamColor(state, teamId) {
  const i = state.teams.findIndex((t) => t.id === teamId);
  if (i < 0) return '#9ca3af';
  return PALETTE[i % PALETTE.length];
}

export function textColorOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#ffffff';
}
