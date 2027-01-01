// Notes des cellules. crates/cm-io-xlsx/src/notes.rs les lit et les écrit dans les .xlsx.

import { cellMarks, markAt, type Mark } from "./reperes";

export type Note = Mark;

export const MAX_NOTE = 5000;
export const { read: readNotes, set: setNote, move: moveNotes } = cellMarks("cm.note");
export const noteAt = markAt<Note>;
