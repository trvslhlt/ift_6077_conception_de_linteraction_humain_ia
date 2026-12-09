import type {Coordinator} from "./coordinator.ts"

// What each part of the team may use of the Coordinator: the narrowest surface that does its work, so a change to the
// Coordinator shows who it reaches, and a part can be tested against a stand-in of just these.

// An edit through the bus (members.ts, performStep): read the project, claim, request, release.
export type EditContext = Pick<Coordinator, "snapshot" | "claim" | "release" | "request">

// A worker on a piece (utility.ts): edits, its card, the board and notebook it plans on, looks, and what the producer did.
export type WorkerContext = EditContext & Pick<Coordinator, "card" | "board" | "notebook" | "mode" | "jobLate" | "gateway"
    | "modelLog" | "look" | "handChanges" | "templates" | "rules" | "controls" | "offerControl" | "removeControl" | "ledger">

// The Team Lead (captain.ts): a worker's, plus handing out pieces, the controls, takes, style templates and the chat.
export type TeamLeadContext = WorkerContext & Pick<Coordinator, "say" | "event" | "landsWith" | "producerSaid" | "assign" | "cancel"
    | "controls" | "offerControl" | "removeControl" | "setTransition" | "ledger" | "takeLines" | "keepTake" | "recallTake"
    | "restyle" | "newSound" | "mixControls" | "mixDial" | "addPad" | "naturalDial" | "keepGroove" | "lastStyle" | "automateLike" | "stopLike" | "learn" | "styleMix" | "soundsAgainst">
