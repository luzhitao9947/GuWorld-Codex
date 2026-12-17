// The ordinary camera wheel is untouched. Only an intentional right-drag with a refined
// Moonlight Gu in the hotbar reaches this accumulator. Keep the selection between casts.
import { boundedMoonBank } from '../engine/combat';

export class MoonAim {
  bankDeg = 0;
  private travel = 0;
  private lastScroll = -Infinity;

  endGesture(): void {
    this.travel = 0;
    this.lastScroll = -Infinity;
  }

  wheel(e: Pick<WheelEvent, 'deltaMode' | 'deltaY' | 'deltaX' | 'timeStamp'>): void {
    const { deltaMode, deltaY, deltaX, timeStamp } = e;
    // Coalesce small, high-rate trackpad deltas; a common mouse notch is 100–120 px.
    // Never turn one accelerated wheel event into several cuts. Never carry a partial
    // notch through a pause, a direction reversal or a horizontal swipe.
    if (!Number.isFinite(deltaY) || !deltaY || Math.abs(deltaX) > Math.abs(deltaY)) {
      this.endGesture();
      return;
    }
    if (timeStamp - this.lastScroll > 200 || this.travel * deltaY < 0) this.travel = 0;
    this.lastScroll = timeStamp;
    const unit = deltaMode === 0 ? 1 : deltaMode === 1 ? 60 : 600;
    this.travel += deltaY * unit;
    if (Math.abs(this.travel) < 60) return;
    this.bankDeg = boundedMoonBank(this.bankDeg - Math.sign(this.travel) * 15);
    this.travel = 0;
  }
}
