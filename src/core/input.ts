/** Keyboard / mouse state with pointer lock. */
export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private released = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  locked = false;
  enabled = true;

  constructor(private el: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      if (!this.down.has(e.code)) this.pressed.add(e.code);
      this.down.add(e.code);
      if (['Tab', 'Space', 'KeyF'].includes(e.code) || (e.ctrlKey && e.code === 'KeyW')) e.preventDefault();
      // while playing, Ctrl/Alt are game keys (hold-to-crouch): keep browser shortcuts like Ctrl+D / Ctrl+S from stealing focus
      if (this.locked && (e.ctrlKey || e.altKey)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { this.down.delete(e.code); this.released.add(e.code); });
    window.addEventListener('blur', () => this.down.clear());
    window.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      const c = `Mouse${e.button}`;
      this.down.add(c); this.pressed.add(c);
    });
    window.addEventListener('mouseup', (e) => { const c = `Mouse${e.button}`; this.down.delete(c); this.released.add(c); });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    window.addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) { this.down.clear(); }
    });
    window.addEventListener('contextmenu', (e) => { if (this.locked) e.preventDefault(); });
  }

  lock() {
    if (!this.locked) this.el.requestPointerLock?.()?.catch?.(() => {});
  }
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isDown = (code: string) => this.enabled && this.down.has(code);
  wasPressed = (code: string) => this.enabled && this.pressed.has(code);
  wasReleased = (code: string) => this.released.has(code);
  /** Key presses that should work even while gameplay input is disabled (menus). */
  rawPressed = (code: string) => this.pressed.has(code);

  /** Forget presses from this frame (used when a UI consumes the key). */
  clearPressed() {
    this.pressed.clear();
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.mouseDX = this.mouseDY = 0;
    this.wheel = 0;
  }
}

const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};
