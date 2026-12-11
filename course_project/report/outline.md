# Outline

- Abstract
- Introduction
- Related Work
- System / Solution
- Limitations
- Future Work

# TODO

# Notes

## The heart of the project

The last mile of the system we built (the team metaphor and the chat UI) are not the core of what i am proposing here.

### My take

Some thinks that are closer to the heart of what the contributions or themes are (at least what i think is compelling):
- Using genAI to control the tools that synthesize sound is much more powerful, flexible, specifc, and empowering than using gen AI for synthesis alone
- routing user actions through 1) code (very fast), 2) decision AI (quick), 3) LLM agent slow paths with that order of preferrence produces a much more responsive system.
    - if done effectively it can change the type of the interaction from a broken turn-taking iteration to a continuous process
- reserving the ability to modify every aspect or an artifact instead of only having a fully rendered opaque one (like existing audio gen AI)
- creating a control surface that can be distributed
    - the API developed here allows us to split the controls across multiple views, applications, machines, locations, and users. Each of those specific interfaces could have their own types of interactions and input modalities. for example:
        - one person has a mood board that they add and remove images from to drive the vibe of a composition
        - controls could be divided amongst a community listening to the project as a stream so that tons of people are producing the composition
        - speech input would allow people with vision or motor impairments to verbally direct the project
        - a play's text/direction could be provided ahead of time to create a fluid composition that can be queued to move from section to section. A video analysis model could watch the play when it is performed to synchronize the playback with the action. So actors would still be able to use their own discretion on pacing, etc.
- who is this for?
    - it feels like everyone
        - musicians, non-producers: quickly sketch ideas, import ideas, modify compositions without having to learn the DSL of a software environment
        - producers, non-musicians: this is me. i can edit but can't generate musical ideas. this is a highly iterative process to making it quick helps immensely
        - children: using whatever language they can muster
        - musician producers: save lots of time navigating menus and building controls/macros. the demonstration interaction could really help here
- allowing creativity to be more asynchronous
    - critiquing and shaping the knowledge base so that later generations reflect their tastes
    - an artist could even release their own 'sensibility' (as a knowledge base) and then fans could explore by creating pieces using that knowledge base. contrast this dynamic with the artist creating a fixed body of work and the listeners having to comb through it, finding aspects that they like divided amongst many songs
- continuous experience of the audio during development
    - this ties to one of the goals of direct manipulation

That's all that comes to mind ATM. I shold have written more down when it occurred to me.

### Claude's take

#### The core idea
**AI should play the instrument, not replace the recording.** A request becomes a live, reversible change to the
producer's own open project, made while it plays. It is not a new, closed piece of audio.

Three of the points in "My take" are this one idea:
- controlling the tools that make sound, rather than generating the sound;
- keeping every part of the artifact editable;
- hearing the audio continuously while working on it.

The code → decision AI → agent routing is what makes it practical. Without it, "live" turns back into turn-taking.
The routing is the main technical idea; the openness of the artifact is the main interaction idea.

#### Missing from "My take": controls built for each request
It's in the demo notes ("the system builds the handle your intent needs"), not in "My take". It's the strongest
link to the theory:
- Language is the opposite of direct manipulation: indirect, with no continuous view of the object.
- In TakeDo, language *makes* a direct-manipulation handle (the DnB slider, a level dial, the crusher panel), which
  you then ride by hand.
- So language narrows the gulf of execution for intents that are hard to put into words, and the control it creates
  keeps tuning continuous, incremental and reversible, as Shneiderman's principles ask.
- Hand gestures going back in as demonstrations close the loop the other way.

That's deep engagement with one theory, which the assignment asks for, rather than a mention of four.

#### Who it's for: opening up who can produce, and enlarging what DAW users can do (revised after the producer's pushback, 2026-12-10)
My first take said to pick one user. Wrong for this project: widening who can produce audio with digital tools is
the point, so it belongs in the thesis, not in Future Work. And it's two claims, not one: more people can produce,
and people who already use DAWs can do more. Keep both, and make them claims the report argues and the evaluation
tests.
- **Why the design serves many users at once, not a lowest common denominator:**
  - **One input across the whole range of language,** from casual to technical: "make it sadder", "push the bass
    into the chorus" and "high-pass the keys at 200 Hz" all go through the same notes. Each user works at their own
    semantic distance: a novice states the intent, an expert states the parameters.
  - **The generated controls meet each user at their level.** A novice gets a "Lofi" dial; an expert asks for "a
    knob for the reverb" or a macro across several parameters.
  - **Nothing hides the DAW.** openDAW stays underneath, every change is ordinary editable project data, so an
    expert never hits a ceiling and a novice can grow into the tool.
  - **This is direct manipulation's own promise.** Shneiderman claimed it serves novices and experts alike. TakeDo
    adds language in front to lower the floor (the gulf of execution for someone who doesn't know the DAW's terms)
    and keeps direct manipulation underneath so the ceiling stays high.
- **Enlarging what DAW users can already accomplish** (the higher ceiling, not only the lower floor):
  - **Beyond two hands.** One idea ("let the bass breathe in the verse, push it in the chorus") is coordinated edits
    across many tracks and values. An expert can make them, but not while the track plays. TakeDo makes them live, and
    several at once (many changes in flight).
  - **Controls that don't exist until asked for.** A dial for "how far toward DnB" blends whole arrangements; a
    macro across several parameters is built on request instead of by menu work.
  - **Moves that are impractical by hand:** a style change across parts, sounds, grooves, effects and mix in
    seconds, gliding in during playback; trying "now jazz" and taking it back halfway with ✗.
  - **Their gestures become reusable direction:** "vary the crunch like I did" turns a hand move into a kind of
    action the agents can repeat in similar ways.
  - **Theory:** direct manipulation acts on one object at a time, at the speed of the hands. Delegation extends the
    reach past that while keeping each change open to direct manipulation afterward.
- **The groups from "My take", each with what they get:** musicians who aren't producers (sketch and shape ideas
  without learning the software's vocabulary); producers who aren't musicians (generate the musical material they
  can judge but can't write); musician-producers (skip menus and macro building; demonstrations help most here);
  children and newcomers (whatever language they have); people with vision or motor impairments (speech instead of
  mouse and screen).
- **Be honest about the evidence:** the prototype has been used by one of these groups (a producer who isn't a
  musician). The breadth is argued from the design and tested in Planned Evaluation, not shown yet.
- **For Planned Evaluation:** recruit across the groups and compare. Do novices and experts both reach their
  intent? Where does each land on the range of language? Does the floor drop without the ceiling dropping? For
  experienced DAW users, also test the gain: tasks they can't do live by hand (coordinated multi-track changes during
  playback), with and without TakeDo.

#### Strengths
- **Reversibility changes the mixed-initiative trade-off.** Horvitz weighs the cost of acting on a wrong guess.
  Because ✗ undoes a change cleanly even halfway through, TakeDo can act at lower confidence. That's why "now jazz,
  then ✗" feels safe.
- **Judging instead of generating** (report notes, 2026-12-07), with evidence: the templates, the sound verdicts and
  the rules learned from corrections. It fits a producer who isn't a musician.
- **The latency numbers make the case concretely:** a jazz bass line in 15.8 s written by code against 75 s written
  by a model; a style change's first edit in 0.1 s.
- **Not turn-based: many changes in flight at once.** Distinct from latency (not waiting on a slow request): nothing
  waits on anything else.
  - The Team Lead hands pieces to workers that run in parallel (`takedo/README.md`, "The captain and its workers").
  - An edit for a later bar replies "scheduled" right away and lands on its own, so a staged plan doesn't wait out
    each ramp.
  - Each request has its own card; ✗ on one reverts only that request while the others keep landing ("now jazz, then
    ✗" in the demo).
  - The producer keeps typing, riding dials and pressing switches throughout; the music never stops.
  - **The UI is non-blocking.** The producer is almost never locked out while waiting for generation. A card whose
    work is still coming shows it (dashed border, italic state) but locks nothing. The only times the chat input
    is disabled (`takedo/page/TakeDoPanel.tsx`): until the session's way of working is picked at the start, and while
    the connection to the backend is down. Contrast chat assistants, where the next message waits for the current
    reply.
  - **Caveat:** the Team Lead's own planning turns are queued one at a time (`takedo/backend/src/captain.ts`, its
    turn queue). The work overlaps; the planning of each request doesn't.
  - **Theory:** Norman's action cycle assumes one action, its evaluation, then the next. TakeDo runs several cycles
    over each other, which gives the gulf of evaluation a new problem: which change made the sound you just heard?
    Cards that each own their changes are the system's answer, an incomplete one (weakness 2).
  - **Metaphor:** a real producer talks over a band that's still playing; they don't wait for each player to finish.
- **It doesn't prescribe a workflow.** TakeDo can come in at any point of an existing way of working, and at several
  points in the same one. (The producer's point, 2026-12-10: missing from many of the papers reviewed in the course.)
  - **Any stage of a song.** It works on whatever openDAW project is open: a near-empty sketch, an imported piece
    (`demo_bach.odb`), a finished arrangement to remix or mix. The session's mode (Compose or Perform, picked at the
    start) changes how it acts, not which stage it serves: writing in the studio, or performing live.
  - **In and out at will.** openDAW stays fully usable underneath. The producer can edit by hand, ask TakeDo, then
    go back to the hand, in any order, in one session. Nothing has to be done "in TakeDo" first.
  - **Its output is the tool's own data.** Every change is ordinary openDAW project data, so what comes out goes on
    through the producer's usual steps (keep editing, export the `.odb`) without a hand-off from a separate tool.
  - **Contrast with the readings.** Many of the systems reviewed are standalone environments built for one stage
    of a task, with their own representation: Luminate (ideation, through generated dimensions), Sensecape
    (exploring and making sense, on a canvas), VISAR (planning argumentative writing), TaleBrush (story generation
    with a sketched curve). They work well for their stage, but the user has to adopt their workflow to get the
    benefit. (Check each one's framing before writing this up; some may say they plug into existing tools.)
  - **Closer precedents:** DirectGPT and Stylette act on an existing artifact (text, code, vector images; a web
    page's CSS). Maes (Shneiderman & Maes 1997): an agent isn't a substitute for a good interface, and "users still
    need to be able to bypass the agent". Textoshop borrows a familiar workflow by analogy ("rethink existing
    workflows, while capitalizing on familiar features"), but is still a new tool.
  - **Theory:** this is what keeping direct manipulation underneath buys beyond control: the agents are an
    *addition* to the producer's instrument, not a replacement for it, so adoption costs nothing up front.
  - **Caveat:** it is tied to one DAW, openDAW. The approach should carry over to any tool with a scriptable
    project model, but a producer working in another DAW today can't use it.

#### Weaknesses to state honestly
1. **"Continuous" only holds for requests the system already covers.** The fast paths are fast because templates
   and code were written ahead of time. A request outside them goes to a worker and takes 30 s or more: back to
   turn-taking. The gulf of execution is narrow only for familiar requests. An insightful limitation, not an
   obvious one.
2. **The gulf of evaluation is underdeveloped.** Cards show what was asked, but the agents can't hear what they did.
   Dials that do nothing and members failing without saying so have been the top bugs: an evaluation-gulf problem.
   Overlapping requests make it harder: with several changes landing at once, it's hard to tell which one made a
   sound, and cards only say what each request asked for.
3. **All the evidence comes from one person, who is also the designer.** Fine for this report, but it should drive
   Planned Evaluation, which should test the claim about breadth across user groups. Whether the stored taste
   carries over beyond demo_bach is untested.
4. **The team metaphor has limits.** Not the core, but it does work: it says who to address and who owns each
   change. Its limit: real session players push back and suggest ideas; these agents only comply.

#### Move to Future Work
- **The distributed control surface** (mood board, crowds on a stream, a play cued by video). The API makes it
  plausible, but it's untested, and it raises a problem the change bus doesn't solve yet: whose intent wins when
  several *humans* hold controls?
- **Releasing an artist's sensibility as a knowledge base.** A striking idea for the conclusion's broader impact,
  not a claim.

#### A possible thesis
> Generative AI is most useful in creative tools when it acts on an open, editable artifact during the work, not
> when it produces a closed one. Routing each request through code, then a fast model, then an agent keeps the loop
> continuous. Turning each request into a reversible change with its own controls keeps the user in direct control.
> Together they open producing to people who can describe what they want but can't operate the tool, and let those
> who can operate it do more than their hands allow.
