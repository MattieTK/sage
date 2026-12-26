# Motion between places

Going from page to page has no motion: the page you picked is there on the next frame. Motion is for the few moments when one whole surface takes another's place, where a cut reads as a glitch.

| Where | What moves | How |
| --- | --- | --- |
| Sidebar folding and opening (⌘\, its edge button) | The edge slides over rows already in their places; the page beside it follows | A CSS transition of its width, plus a view transition that fades the old rows |
| Focus mode (⌘⇧↵) | The sidebar slides off the window's edge | CSS transition |
| Sidebar on a phone | A drawer slides over the page. Picking a page shows it at once, behind the drawer as it leaves | CSS transition |
| Another workspace | The sidebar's rows slide left or right, by the order in the workspace menu. The page fades | View transition |
| Settings tabs | One underline slides to the tab. The new section drifts in 16px from that side | CSS transition and animation |
| Settings on a phone | A section slides over the list, and back | View transition |
| Opening after signing in, or *Try without an account* | The old page fades, the sidebar and status bar come in from their edges, the page rises | View transition |

## Rules

- **Nothing waits for motion.** What's new is usable while it moves. `::view-transition` takes no pointer events, and the sidebar and page stay live while the sidebar folds.
- **Load first, then move.** A view transition freezes the page until its change is made, so the change has to be short. `App.transition` reads the next workspace while the old one is still on screen and working, then swaps them in one step.
- **An ordinary load has no motion.** A reload opens straight into the workspace.
- **Arriving is faster than it looks, leaving is faster still.** `--dur-3` in, `--dur-2` out, always on `--ease-out`. `--dur-4` is for a whole screen's travel. The arrival runs longer, because it's seen once per device.
- **Reduced motion turns it all off** in the stylesheet. The change still happens in one step, so there's no flash in between.

## How it works

`move(kind, change, direction)` in `src/client/motion.ts` sets `data-motion` and `data-direction` on the root element and makes the change as a view transition. The styles at the end of `src/styles.css` name the parts that become pictures, for that kind only. The root itself has no name, so everything else stays live. `data-moved` is set once the change is made, for parts that belong in only the old or only the new picture.

## Tried and dropped

- **The whole window sliding between workspaces:** too much movement for something done many times a day.
- **Scaling the old workspace back, or a plain crossfade:** both workspaces open on today's journal, so the heading appeared twice, slightly apart. Fading in place keeps it still.
- **Sage's mark flying to the workspace's avatar on arrival:** it crossed the workspace's name on the way.
- **Motion on the Agent panel, menus and the palette:** not part of this. The Agent panel still opens and closes in one step.

## What to look out for

- **Pictures are painted over the live page.** Anything that floats above a named part needs a name too, or it goes underneath. Toasts, dialogs and the phone's + button have theirs.
- **A group with `animation: none` follows its live element.** That's how the sidebar's picture stays clipped to an edge that's moving by a CSS transition.
- **`@starting-style` also applies when a component mounts.** Used for the sidebar coming back from `display: none`, it slid in on every load and every workspace switch. It's hidden with `visibility` instead.
- **A crossfade holds still only where both pictures are the same.** Between two different pages it blurs them together, so the old one leaves first (`ws-left`).
- **A swipe back is drawn by the browser.** `popstate` says so with `hasUAVisualTransition`, and the app then adds nothing.
- **WebKit's screenshots during a view transition can be wrong.** Playwright showed the incoming rows in their final place while they were still moving. Check with a video recording and `getAnimations()`.
