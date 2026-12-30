// The "latest update" half of the welcome popup shown when a reef is entered
// (ReefScene3D.js). Players see it once per `id`, so give each new note a new
// id — it is not tied to the version number, and a small fix release can leave
// it alone.
export const WHATS_NEW = {
  id: '2026-12-clear-water',
  title: 'New: a clearer reef',
  points: [
    ['🌊', 'A whole new look — teal water, sun rays, golden sand, seagrass meadows and resculpted corals.'],
    ['🏠', 'Fish now sleep inside their caves and anemones.'],
    ['🎟', 'Event quests start fresh every day, and reached milestones can be claimed once a day.'],
    ['⚙', 'Settings has a Graphics choice: Smooth, Auto or Sharp.'],
  ],
};
