# Interaction design: working notes

Ideas being worked through, not a spec. Nothing here is decided until it moves to [FEATURES.md](FEATURES.md).
The clickable prototype is [`../poc/interaction_prototype/index.html`](../poc/interaction_prototype/index.html)
(open the file in a browser, or the published copy at https://claude.ai/artifact/H88iGx4JnGSE1dDVYEin64). The team
is scripted and the DAW is a mock-up: tracks, a playhead, mute buttons and one filter knob.

## Surfaces

- **The DAW.** openDAW as it is. The producer can work in it at any time, also during a performance.
- **The team button.** Floats over the DAW (as in the `team_view` POC); opens the team view.
- **The team view.** One view that grows through the session. When it first opens it holds the project overview
  and the chat with the team lead. As members join, their cards appear beside the chat. Same view, later stage;
  not a second screen. Built (2026-11-21) as three columns: activity (connection, overview, every edit and where it
  is), the team (a card per member: area, what it's doing, the controls it offers), and the chat.

## Who speaks in the chat

Decided by the producer (2026-11-21). The chat is a high-level conversation with the Team Lead, like talking to a
bandmate mid-session: short, plain, no technical reports. The producer talks to the Team Lead and hears back from it.
The other members speak in the chat only when:
- the producer addresses one (`@mix_engineer …`): it answers itself;
- one has a direct question for the producer;
- one has controls ready for the producer to use;
- the producer moved one of its controls (decided 2026-12-03): what's said about the move, the reply and the
  reports on the work it started, comes from the member that owns the control, in the first person. The Team
  Lead still decides and assigns; only the voice is the member's. A move of several members' controls at once
  stays the Team Lead's.

Otherwise what members do shows in the activity column and their cards, not the chat. A piece of a direction that
didn't happen (refused, failed, a held control) is passed on by the Team Lead in a line. Built in the backend
(`Coordinator.report`; a control's owner's voice in `Captain`); members' questions and controls aren't built yet.

## A session, step by step

The sketch's example: evolve a lo-fi beat into a house track.

1. **Open.** The producer clicks the team button. The view shows the project overview (FEATURES.md, "Project
   overview") and asks for the mode, Compose or Perform ("Modes"); the chat opens once one is picked, with the team
   lead asking what they want to do.
2. **Say the goal.** "Let's slowly evolve the base project from a lo-fi beat to a house track." The team lead
   says who it's bringing in; their cards appear, each with its **direction** (what it understood its job to be)
   and the **controls** it proposes ("Designing synths from a range of time periods", with a 1980–2000 dial).
3. **Adjust before playing.** The producer edits a direction in words, nudges a control, or removes a member.
4. **Play.** The producer starts playback in the DAW. The team works ahead of the playhead. The producer steers
   in three ways, mixed freely:
   - **Chat.** Goes to the team lead by default; `@member` addresses one member ("@mix_engineer the kick is
     too loud"). The team lead answers or passes it on and says so.
   - **Controls.** Each card's controls are directions, not parameter changes (TAKEDO_API.md, "Controls"):
     moving the era dial to 1995 changes what the instrument designer does next. The card should show it was
     heard (a "next: …" line).
   - **The DAW.** Playing along or demonstrating ("like that"). The change log shows the team what changed; the
     member it concerns says what it took from it (FEATURES.md, "Requests by demonstration").
5. **Stop.** Playback stops; the team can say what it did and what's left. Whether this is a phase of its own
   ("post-mortem") or just the chat continuing is open.

## Directions held by the Team Lead

Some directions go to the Team Lead, which splits them among members ("evolve this into house": the drum
programmer gets the groove, the instrument designer the sounds, the mix engineer the low end). The producer needs
to see and steer these, not only each member's piece. In the team view, above the member cards, each active
direction shows:

- its text, as the producer gave it;
- who it was split among, and each member's piece;
- a control for the whole direction: Pace for the goal (how often members change something), Strength for later
  ones (how much it should show);
- Cancel: the members drop their pending changes for it and go idle unless another direction still involves
  them. What already landed stays.

Each member card says which direction(s) its work comes from. A message to `@member` goes to that member only and
doesn't become a Team Lead direction.

**Changing a direction goes through the chat**, so there is no separate editing UI. Each direction has a tag made
from its first words (`#slowly_evolve_this`), which stays the same when it's reworded. The direction's Edit
button starts a message, `@team_lead #slowly_evolve_this `, and the producer finishes it: "faster", "less",
"cancel it", or new wording (the card then shows what it was). Typing `#` in the chat lists the directions. The
dial and Cancel stay on the card as shortcuts.

Open: whether directions end on their own ("done: it's house
now"); how directions that pull against each other get resolved, and whether the producer sees that.

## How fast a control responds, and showing it

- **Intent controls should usually be Jev-interpretable.** Jev chooses rather than invents, so when a member
  makes a control it also prepares a few options along its range, each described by its character ("hectic:
  16th hats, ghost snares, a fill every 2 bars"). Moving the control: code puts the position in words ("most of
  the way toward hectic"), Jev picks the option (~0.1 s), and the edit lands on the next bar. Positions no option
  covers, or an unsure answer, go to the member (slow path), which prepares more. Options that need new notes
  are written in the background, a phrase or two ahead. A control whose options always follow the same fixed
  order is really a macro.
- **Three styles, named by when you'll hear the change:** instant (macros: as your hand moves), quick (an intent
  control with options ready: the next bar), slow (an intent control the member has to work out: a phrase or so).
  A control's style shows the response to the *next* move and can change as the member prepares more options:
  a slider with labelled marks where options are ready, and an unfinished-looking stretch where they aren't.
  For a slow control only the last position counts.
- Feedback: instant controls change the sound; quick ones show "next: … bar 21" at once; slow ones show
  "working on it", then the plan and a countdown to when it lands.
- Icons: hare for quick, tortoise for slow (the usual fast/slow symbols on machines); instant controls could go
  unmarked, since they behave like the DAW's own. On a slider the icon marks the stretch, so the tortoise stretch
  visibly shrinks as options get prepared. Each icon also has words on hover/focus ("next bar", "a phrase or so")
  and an accessible label.

Open: whether showing the speed changes how producers use AI controls, and how much they trust them.

Reference for building controls and rich chat lines (noted 2026-11-22, a reference, not a spec): A2UI
(https://a2ui.org/). An agent streams declarative JSON. A surface is a flat list of components from a catalog the client
owns (Card, Text, Slider, ChoicePicker, Button, …), with values bound by path into a data model the agent can update
on its own. A user's action goes back to the agent as a named event with its context. The shapes to borrow: a member's
controls as a surface on its card; moving one as an event the member hears; the page rendering only components it
knows (no agent-written HTML); and the same components inside a chat line (a question with choices).

Built (2026-11-22), first piece: the utility (shown as the Team Lead) puts intent dials on its card with
`offer_control` (a label, its two ends in the producer's words, what it means, a start position; at most 3). The page
draws them from that data as range inputs; letting go sends the position, which reaches the utility as `control_moved`
(only the latest position, if it moved again while the utility worked) and is acted on like a direction. The card
shows "heard: …" at once. Dials are kept in the notebook ("controls"), so the model sees their positions with every
message. All slow-style (tortoise): no Jev options, no macros, no chat-line components yet. `make scenario
SCENARIO=controls`: a "Lofi" dial (clean → dusty tape) offered with the lofi direction; moving it to 1 and back to 0.2
got a one-sentence reply and its ramps within ~5 s each.

## Modes

**Compose or Perform, picked before the chat opens.** Decided by the producer (2026-12-03). A session starts with
the producer picking one of two modes; until they do, the chat is locked (nothing can be sent). The team is told the
mode and works by it:
- **Compose.** Anything may change, anywhere in the song, including bars already played: nothing played is a take.
  Changes needn't glide or fade; jumps are fine. A plain change of a setting holds for the whole song: it's written to
  the setting, not as a point in its automation, and it may overwrite automation already there (a part parked while
  playing is parked from bar 1). Automation the producer asks for ("add motion") is still automation. Parts and effects
  may be deleted (the producer, 2026-12-03: "in compose mode it should be able to delete elements. it is already doing
  that implicitly by applying destructive actions to clips and automation points"): one taken out or replaced is
  deleted, and parked ones when the producer asks.
  Changes happen as soon as possible, not scheduled for a bar (the producer, 2026-12-03, session bd682b90: "in compose
  mode changes should happen as soon as possible. they should not be scheduled"); automation over the loop is written
  into its lane at once, not as moves that wait for their bars.
- **Perform.** Keep it smooth and lose nothing: changes glide and parts fade, nothing is deleted (a part or effect
  taken out is parked), the producer's hand moves are recorded, a setting whose automation would be switched off is left alone, and with the loop off, bars already
  played are the producer's take. This is today's behaviour while playing.

Why: the 2026-12-03 session (8805f711). The producer was building a song, each play from bar 1, but playing with the
loop off was taken for a jam (`jamming`: playing and loop off). The acoustic kit couldn't go in before bar 8 (bars
already played), and the 808, parked while playing, was muted only from bar 21: it kept playing under the new kit
in bars 1–20, and every fix was refused for its automation. The mode replaces that guess.

Built (2026-12-03): the gate. The chat column shows the two choices in place of the chat until one is picked, then a
"Compose mode" or "Perform mode" line under its heading; picked again for each project opened. The backend logs it and
keeps it (`Coordinator`, the `mode` message). Compose acts (same day): every edit lands at once, nothing played is a
take, a plain change clears the setting's automation and holds for the whole song, no glide is added, a worker's edits
go out at once with their results; automation is drawn point by point (`automate`); a replaced part and an effect taken out are deleted, and scripts may
delete a track. The team is told the mode with every
turn and job. Perform is the behaviour from before.

Open: whether the mode can be switched mid-session (and how, in the chat or the picker); what the Team Lead says
when an ask fits the other mode better ("make the whole song…" while performing).

Superseded: the sketch's four modes (Ready, Planning, Performing, Post-mortem) and the idea of following the
transport with no switch of its own.

## Inactive roles

Easiest first: cards only for members who have joined. The `@` menu lists every role, so the producer can still
find what the team can do without the view getting crowded. Revisit if it turns out nobody discovers roles that
way.

## Roles

Not settled. Some may be abstract, made concrete per session: a *musician* role becomes a pianist or a guitarist.
The prototype uses a handful of examples.

## Open

- What a card shows during a performance: direction, controls, and what it's doing now / next. Too much at once?
- How chat during playback stays short enough to read at a glance.
- How the producer approves or vetoes a pending change (FEATURES.md, "Visible presence") from a card.
- Whether a member can propose a new control mid-performance, and how that is accepted without stopping.
