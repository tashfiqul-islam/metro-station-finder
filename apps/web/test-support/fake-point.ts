/** A div pixel like Google's `Point`: `equals` on the prototype, so a point compares by its x and y. */
export class FakePoint {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
  equals(other: FakePoint | null): boolean {
    return other !== null && other.x === this.x && other.y === this.y;
  }
}
