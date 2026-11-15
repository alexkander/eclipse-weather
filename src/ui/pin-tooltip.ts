import { element } from './dom';

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;

export type TooltipContent = () => (Node | string)[];

export class PinTooltip {
  private readonly panel = element('div', { className: 'pin-tooltip', role: 'tooltip', id: 'pin-tooltip' });
  private pinId: string | null = null;
  private content: TooltipContent | null = null;
  private sticky = false;

  constructor(private readonly container: HTMLElement) {
    this.panel.hidden = true;
    document.body.append(this.panel);
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.hide();
    });
    addEventListener('resize', () => this.hide());
    container.addEventListener('scroll', () => this.reposition(), { passive: true });
    document.addEventListener('pointerdown', (event) => {
      if (!this.sticky || this.pinId === null) return;
      const target = event.target as Node;
      if (!this.panel.contains(target) && !this.anchor()?.contains(target)) this.hide();
    });
  }

  attach(button: HTMLButtonElement, pinId: string, content: TooltipContent): void {
    button.setAttribute('aria-describedby', 'pin-tooltip');
    button.addEventListener('mouseenter', () => this.show(pinId, content));
    button.addEventListener('mouseleave', () => {
      if (!this.sticky) this.hide();
    });
    button.addEventListener('focus', () => this.show(pinId, content));
    button.addEventListener('blur', () => {
      if (!this.sticky) this.hide();
    });
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (this.pinId === pinId && this.sticky) {
        this.hide();
        return;
      }
      this.show(pinId, content);
      this.sticky = true;
    });
    if (this.pinId === pinId) {
      this.content = content;
      this.refresh();
    }
  }

  show(pinId: string, content: TooltipContent): void {
    if (this.pinId !== pinId) this.sticky = false;
    this.pinId = pinId;
    this.content = content;
    this.render();
  }

  hide(): void {
    this.pinId = null;
    this.content = null;
    this.sticky = false;
    this.panel.hidden = true;
  }

  refresh(): void {
    if (this.pinId === null) return;
    if (!this.anchor()) {
      this.hide();
      return;
    }
    this.render();
  }

  private anchor(): HTMLElement | null {
    if (this.pinId === null) return null;
    return this.container.querySelector<HTMLElement>(`[data-pin-info="${CSS.escape(this.pinId)}"]`);
  }

  private render(): void {
    if (!this.content) return;
    this.panel.replaceChildren(...this.content());
    this.panel.hidden = false;
    this.reposition();
  }

  private reposition(): void {
    const anchor = this.anchor();
    if (this.panel.hidden || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    this.panel.style.maxWidth = `${Math.min(320, innerWidth - 2 * VIEWPORT_MARGIN)}px`;
    const { width, height } = this.panel.getBoundingClientRect();
    let left = rect.right - width;
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, innerWidth - width - VIEWPORT_MARGIN));
    const below = rect.bottom + ANCHOR_GAP;
    const above = rect.top - ANCHOR_GAP - height;
    const top = below + height <= innerHeight - VIEWPORT_MARGIN || above < VIEWPORT_MARGIN ? below : above;
    this.panel.style.left = `${left}px`;
    this.panel.style.top = `${Math.max(VIEWPORT_MARGIN, top)}px`;
  }
}
