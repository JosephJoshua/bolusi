// A signature being taken from a photo of signed paper: the box around it on the photo, how the
// photo lies, and the signature that comes out. It finds the signature by itself first; the person
// then moves the box where it is wrong. The phone and the PC each draw it their own way.
import { bytesToBase64 } from '@bolusi/core';

import {
  extractSignature,
  findSignature,
  type PhotoPixels,
  type PhotoRegion,
  type Turns,
} from './signature-photo.js';
import { encodeSignaturePng, type SignatureBitmap } from './signature-png.js';

/** A photo whose pixels can be read, whole or in part. */
export interface PaperPhoto {
  /** What an image on the page shows. */
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  /** The pixels of `region`, made smaller until its longer side is at most `longest`. */
  readonly read: (region: PhotoRegion, longest: number) => Promise<PhotoPixels>;
  /** Lets go of what reading it holds, once nothing is read from it any more. */
  readonly close?: (() => void) | undefined;
}

export interface PaperSignatureView {
  /** The box around the signature; null while it is looked for. */
  readonly region: PhotoRegion | null;
  /** The signature is being taken out again. */
  readonly reading: boolean;
  readonly signature: SignatureBitmap | null;
  /** The box cuts through a stroke. */
  readonly cut: boolean;
  /** The signature as a picture to show. */
  readonly uri: string | null;
  /** The photo could not be read: it is taken again. */
  readonly failed: boolean;
}

export type PaperHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const WHOLE: PhotoRegion = { x: 0, y: 0, width: 1, height: 1 };
/** Where a signature is when none was found: what the camera was pointed at. */
const MIDDLE: PhotoRegion = { x: 0.1, y: 0.25, width: 0.8, height: 0.5 };
const SMALLEST = 0.08;
/** Enough to find it by, and enough for the 800 pixels a signature is kept at. */
const FIND_PX = 560;
const READ_PX = 800;

const between = (value: number, least: number, most: number): number =>
  Math.min(most, Math.max(least, value));

/**
 * What a press at `x`, `y` (shares of the photo) takes hold of: a corner within reach, the box when
 * inside it, otherwise the nearest corner.
 */
export function handleAt(
  region: PhotoRegion,
  x: number,
  y: number,
  reach: { readonly x: number; readonly y: number },
): PaperHandle {
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  const west = Math.abs(x - region.x) < Math.abs(x - right);
  const north = Math.abs(y - region.y) < Math.abs(y - bottom);
  const corner = `${north ? 'n' : 's'}${west ? 'w' : 'e'}` as const;
  // A small box keeps a middle to move it by.
  const near =
    Math.abs(x - (west ? region.x : right)) <= Math.min(reach.x, region.width / 3) &&
    Math.abs(y - (north ? region.y : bottom)) <= Math.min(reach.y, region.height / 3);
  const inside = x > region.x && x < right && y > region.y && y < bottom;
  return inside && !near ? 'move' : corner;
}

/** `region` after `handle` moved by `dx`, `dy` (shares of the photo), never off the photo. */
export function draggedRegion(
  region: PhotoRegion,
  handle: PaperHandle,
  dx: number,
  dy: number,
): PhotoRegion {
  if (handle === 'move') {
    return {
      ...region,
      x: between(region.x + dx, 0, 1 - region.width),
      y: between(region.y + dy, 0, 1 - region.height),
    };
  }
  let { x, y } = region;
  let right = x + region.width;
  let bottom = y + region.height;
  if (handle.endsWith('w')) x = between(x + dx, 0, right - SMALLEST);
  else right = between(right + dx, x + SMALLEST, 1);
  if (handle.startsWith('n')) y = between(y + dy, 0, bottom - SMALLEST);
  else bottom = between(bottom + dy, y + SMALLEST, 1);
  return { x, y, width: right - x, height: bottom - y };
}

/** Lets the page draw what it says before the arithmetic holds the thread. */
const drawn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

export class PaperSignature {
  private view: PaperSignatureView = {
    region: null,
    reading: true,
    signature: null,
    cut: false,
    uri: null,
    failed: false,
  };
  private turns: Turns = 0;
  /** The latest reading asked for; an earlier one that ends after it is dropped. */
  private asked = 0;
  private readonly listeners = new Set<() => void>();

  constructor(readonly photo: PaperPhoto) {
    void this.start();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly snapshot = (): PaperSignatureView => this.view;

  /** The box while it is dragged; `settle` reads it once it is let go. */
  readonly moveTo = (region: PhotoRegion): void => {
    // What was read no longer belongs to the box, so it cannot be kept.
    this.asked += 1;
    this.show({ region, reading: true });
  };
  readonly settle = (): void => void this.read();

  /** A quarter turn to the right, for paper photographed on its side. */
  readonly turn = (): void => {
    this.turns = ((this.turns + 1) % 4) as Turns;
    void this.read();
  };

  private show(change: Partial<PaperSignatureView>): void {
    this.view = { ...this.view, ...change };
    for (const listener of this.listeners) listener();
  }

  private async start(): Promise<void> {
    try {
      await drawn();
      const found = findSignature(await this.photo.read(WHOLE, FIND_PX));
      if (found === null) {
        // Nothing is taken from a guess: the person puts the box on the signature first.
        this.show({ region: MIDDLE, reading: false });
        return;
      }
      this.show({ region: found });
    } catch {
      this.show({ reading: false, failed: true });
      return;
    }
    await this.read();
  }

  private async read(): Promise<void> {
    const { region } = this.view;
    if (region === null) return;
    this.asked += 1;
    const asked = this.asked;
    this.show({ reading: true });
    try {
      await drawn();
      if (asked !== this.asked) return;
      const pixels = await this.photo.read(region, READ_PX);
      if (asked !== this.asked) return;
      const taken = extractSignature(pixels, this.turns);
      const signature = taken?.signature ?? null;
      const uri =
        signature === null
          ? null
          : `data:image/png;base64,${bytesToBase64(encodeSignaturePng(signature))}`;
      this.show({ reading: false, signature, cut: taken?.cut ?? false, uri });
    } catch {
      if (asked === this.asked) {
        this.show({ reading: false, signature: null, cut: false, uri: null, failed: true });
      }
    }
  }
}
