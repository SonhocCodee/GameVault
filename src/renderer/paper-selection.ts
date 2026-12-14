/** Switching tabs starts a new CSS animation. Re-selecting the same tab keeps its pseudo-element. */
export function replayPaperSelection(event: { target: EventTarget }) {
  if (document.documentElement.dataset.gamevaultTheme !== 'theme-phantom-blade-zero') return;
  const button = event.target instanceof Element ? event.target.closest('button') : null;
  if (!button || button.disabled) return;
  for (const animation of button.getAnimations({ subtree: true })) {
    if (animation instanceof CSSAnimation && animation.animationName === 'gv-pbz-paper-reveal') {
      animation.currentTime = 0;
      animation.play();
    }
  }
}
