export type Pair = [number, number];
export function area(points: Pair[]): number;
export function perimeter(points: Pair[]): number;
export const SAMPLE_GEOMETRY: {
  ground: {
    size: Pair;
    walls: [number, number, number, number][];
    rooms: { name: string; poly: Pair[] }[];
    doors: {
      hole: [number, number, number, number];
      hinge: Pair;
      open: Pair;
      closed: Pair;
      w: number;
    }[];
    windows: { side: string; a: number; b: number; type: string }[];
    table: { c: Pair; d: number; chairs: number; chair: number; chairR: number };
    island: [number, number, number, number];
    bathtub: [number, number, number, number];
  };
};
