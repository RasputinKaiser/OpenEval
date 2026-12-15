# Watchable evaluations

Three new public visual-code cases: Kinetic Marble Lab, Firefly Garden, Pocket Rhythm. Each requests a self-contained interactive canvas artifact with keyboard/touch controls, pause/reset, tempo, visible state, and reduced-motion startup behavior. A deterministic state interface enables bounded VM checks for particle count, time advance, movement, interaction and reset; known-bad static placeholders must fail. These checks are not rendered-quality or full physics/rhythm correctness certification.

Reference solutions appear at `/cases/playground`, explicitly labeled as references, not agent outputs or benchmark scores. Case library links to the playground; individual challenge links and the Watchable playground New Run preset configure evaluation without starting it.

## Try the interactive references

Start in the [public playground](https://rasputinkaiser.github.io/OpenEval/#playground) or open **Case library → Evaluation playground** in the local app. The public examples and the local references use the same HTML. On the comparison chart, open the first illustrative attempt and change the run from Baseline to Prompt revision to see an example boundary bug and its correction.

| Reference | Try it | What to look for |
| --- | --- | --- |
| [Field route](../cases/visual-code/visual-map-route-planner-v2.case.json) | Select Watchtower and advance to Finish. | The path fills as you move. Next stops at the last landmark. Selecting a stop interrupts the tour. |
| [Marble lab](../cases/visual-code/visual-kinetic-marble-lab.case.json) | Pause, reset and launch once. Resume at half speed. | The first launch adds one point with the clock stopped. Look for changes in direction on impact. |
| [Firefly garden](../cases/visual-code/visual-firefly-garden.case.json) | Select two distant water lilies in succession. | The lights gather at the new point, circle it and disperse. |

The two canvas scenes accept touch and pointer input. With the canvas focused, A, S, D and F target four positions from left to right. Space or Enter triggers the center action. A reduced motion preference starts the scenes paused.

The visual-code reference scripts copy the same self-contained documents that the app displays. The checks cover state changes. Evaluating how convincing the motion looks still takes a viewer.

## Playback

Shared artifact previews add Play/Stop, Replay and Tall view. Static preview is the default. Playback runs inline scripts in a sandbox with no same-origin, parent navigation, popups or forms permissions. A prepended CSP blocks network subresources, nested frames, objects and form submissions; external dependencies are unsupported. The preview is an interactive artifact viewer, not an evaluation verdict. Stop/Replay remount and reset the document; use an artifact's own Pause control to preserve simulation state.

Expanded running/pending case previews poll for artifact bytes every four seconds after each request completes; unchanged srcDoc content is retained. Terminal/collapsed stages stop polling. This observes saved file revisions, not a video stream of the agent's desktop, and a changed document restarts its animation.

Validation: new fixture/policy tests 4/4; full tests passed; strict accuracy passed; deterministic self-test 77 pass, 0 fail, 14 optional LLM-judge skips; public-upload audit passed. Browser/build evidence added below after completion. No paid run launched.

Final production build with lint and post-build typecheck passed. Browser-observed marble playback advanced its clock; Pause held 21.9s across reads; Replay reset to 0.2s. Keyboard rhythm input after reset incremented score to 1. Active frame loading overlay was absent after the load-state race fix. Firefly's challenge link selected exactly its case in New Run. Desktop playback and Tall view work; narrow DOM measurements showed no page overflow, but the embedded screenshot compositor produced a scaled/cropped capture, so no exact narrow screenshot claim is made. Browser media emulation did not propagate to the isolated iframe; a dedicated VM test instead verifies all three references start paused when matchMedia reports reduced motion (five playground tests passed). Physical-device input and a provider-generated run remain untested. Preview left on Firefly Garden with playback enabled; browser overrides cleared.
