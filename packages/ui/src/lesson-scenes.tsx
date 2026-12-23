/**
 * The drawings of Latihan, one source for the phone and the PC. Each platform hands in its pens
 * (`LessonPens`): the shapes of an SVG, and a layer that moves. Everything that moves is a layer of
 * its own, so only transforms and opacity run.
 */
import {
  createContext,
  createElement,
  useContext,
  type ComponentType,
  type ReactNode,
} from 'react';

import { art, color } from './tokens.js';

/** A value over one round of the picture: at these parts of it, these numbers. */
export interface Track {
  readonly at: readonly number[];
  readonly to: readonly number[];
  /** How it goes from one to the next; evenly when left out. */
  readonly ease?: 'in' | 'out' | 'both';
}

interface Look {
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly strokeLinecap?: 'round' | 'butt';
  readonly strokeLinejoin?: 'round';
  readonly transform?: string;
  readonly children?: ReactNode;
}
type Size = 'x' | 'y' | 'width' | 'height' | 'rx';
type RectLook = Look & { readonly [side in Size]?: number };
type CircleLook = Look & { readonly cx: number; readonly cy: number; readonly r: number };

/** One drawing of the picture, laid over the ones before it, and how it moves. */
export interface LayerProps {
  /** Sideways and down, in the drawing's own units. */
  readonly x?: Track;
  readonly y?: Track;
  readonly opacity?: Track;
  readonly children: ReactNode;
}

export interface LessonPens {
  readonly G: ComponentType<Look>;
  readonly Path: ComponentType<Look & { readonly d: string }>;
  readonly Rect: ComponentType<RectLook>;
  readonly Circle: ComponentType<CircleLook>;
  readonly Layer: ComponentType<LayerProps>;
}

const Pens = createContext<LessonPens | null>(null);

export const LessonPensProvider = Pens.Provider;

function usePens(): LessonPens {
  const pens = useContext(Pens);
  if (pens === null) throw new Error('A lesson drawing needs the pens of its platform.');
  return pens;
}

const G = (props: Look) => createElement(usePens().G, props);
const Path = (props: Look & { readonly d: string }) => createElement(usePens().Path, props);
const Rect = (props: RectLook) => createElement(usePens().Rect, props);
const Circle = (props: CircleLook) => createElement(usePens().Circle, props);
const Layer = (props: LayerProps) => createElement(usePens().Layer, props);

/** One round of a picture, and of the helper. */
export const PICTURE_MS = 3_200;
export const HELPER_MS = 3_600;

/** The helper nods now and then, in degrees. */
export const HELPER_NOD: Track = { at: [0, 0.8, 0.86, 0.92, 1], to: [0, 0, -9, 7, 0] };
export const HELPER_BOX = '0 0 52 52';

/** The helper who says each sentence: a small phone with a face. */
/** Smiling, or `calm` where there is nothing to smile about. */
export function HelperFace({
  calm = false,
}: {
  readonly calm?: boolean | undefined;
}): React.JSX.Element {
  return (
    <>
      <Circle cx={26} cy={26} r={26} fill={art.shirt} />
      <Rect x={15} y={9} width={22} height={35} rx={6} fill={art.uniformShade} />
      <Rect x={17.5} y={12.5} width={17} height={27} rx={3} fill={art.sky} />
      <Circle cx={22} cy={23} r={2.2} fill={art.uniformShade} />
      <Circle cx={30} cy={23} r={2.2} fill={art.uniformShade} />
      <Path
        d={calm ? 'M22 31h8' : 'M21 29q5 5 10 0'}
        stroke={art.uniformShade}
        strokeWidth={2}
        strokeLinecap="round"
        fill="none"
      />
    </>
  );
}

/** The hand that shows where to press, and its fingertip from the top left. */
export const HAND = { width: 62, height: 70, tip: { x: 21, y: 4 } } as const;

export function HandDrawing(): React.JSX.Element {
  return (
    <>
      <Path
        d="M15 8c0-8 12-8 12 0v22l20 5c7 2 9 7 8 13l-3 13c-1 5-4 8-9 8H29c-4 0-7-2-9-5L5 43c-4-6 3-12 8-7l2 2Z"
        fill={art.skin}
        stroke={color.surface}
        strokeWidth={3.5}
        strokeLinejoin="round"
      />
      <Path
        d="M27 30v12M37 33v10M46 36v8"
        stroke={art.skinShade}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
    </>
  );
}

/** The drawing's own size, which its layers move in. */
export const SCENE = { width: 340, height: 300 } as const;
/** The counter's top edge, behind which both stand. */
const COUNTER = 236;

/** Head, neck and shoulders of someone at the counter, centred on `x`. */
function Person({
  x,
  skin,
  shade,
  children,
}: {
  readonly x: number;
  readonly skin: string;
  readonly shade: string;
  /** Clothes over the body, then hair and face, drawn where they are. */
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <G>
      <Path d={`M${x - 11} 146h22v30h-22Z`} fill={shade} />
      {children}
      <Circle cx={x - 31} cy={128} r={7} fill={shade} />
      <Circle cx={x + 31} cy={128} r={7} fill={skin} />
      <Path d={`M${x - 31} 116q0-32 31-32t31 32v10q0 32-31 32t-31-32Z`} fill={skin} />
    </G>
  );
}

const face = { strokeLinecap: 'round', fill: 'none', stroke: art.hair, strokeWidth: 3 } as const;

function Customer({
  happy,
  hair,
}: {
  readonly happy: boolean;
  readonly hair: 'bun' | 'short';
}): React.JSX.Element {
  return (
    <>
      {hair === 'bun' ? <Circle cx={76} cy={80} r={16} fill={art.bun} /> : null}
      <Person x={76} skin={art.skin} shade={art.skinShade}>
        <Path d="M24 250q0-80 52-80t52 80Z" fill={art.shirt} />
        <Path d="M76 170q52 0 52 80h-26q0-56-26-80Z" fill={art.shirtShade} />
        <Path d="M62 171q14 16 28 0Z" fill={art.skinShade} />
      </Person>
      <Path
        d={
          hair === 'bun'
            ? 'M42 120q-4-42 34-42t34 42q-6-20-22-24-18 14-46 24Z'
            : 'M42 116q-6-40 34-40t34 40l-6-12q-28-8-56 0Z'
        }
        fill={art.bun}
      />
      <Path
        d={happy ? 'M58 112q6-5 12 0M84 112q6-5 12 0' : 'M58 114l11-5M95 114l-11-5'}
        {...face}
      />
      <Circle cx={65} cy={124} r={3.5} fill={art.hair} />
      <Circle cx={88} cy={124} r={3.5} fill={art.hair} />
      <Path d={happy ? 'M66 139q10 11 21 0' : 'M68 145q8-7 16 0'} {...face} />
    </>
  );
}

/** Someone of the store: cap, apron, a smile. Drawn standing at 264. */
function Staff(): React.JSX.Element {
  return (
    <>
      <Person x={264} skin={art.skinDeep} shade={art.skinShade}>
        <Path d="M212 250q0-80 52-80t52 80Z" fill={art.uniform} />
        <Path d="M264 170q52 0 52 80h-24q0-56-28-80Z" fill={art.uniformShade} />
        <Path d="M242 250v-48q22 10 44 0v48Z" fill={art.apron} />
        <Path d="M244 204l8-32M284 204l-8-32" stroke={art.apron} strokeWidth={6} />
      </Person>
      <Path d="M230 112q0-32 34-32t34 32Z" fill={color.primary} />
      <Path d="M222 112q4-7 14-7h62v7Z" fill={art.uniformShade} />
      <Circle cx={252} cy={127} r={3.5} fill={art.hair} />
      <Circle cx={275} cy={127} r={3.5} fill={art.hair} />
      <Path d="M253 140q10 11 21 0" {...face} />
    </>
  );
}

const PHONE_CRACKS = 'M164 158l-10 20 10 8-12 28M154 178l-11-6M164 186l9-4';

type Thing = 'cracked' | 'dark' | 'whole' | 'goods';

function Held({ thing }: { readonly thing: Thing }): React.JSX.Element {
  if (thing === 'goods') {
    return (
      <G strokeLinecap="round" fill="none">
        <Path d="M150 196q-26 2-22-22" stroke={art.hair} strokeWidth={5} />
        <Path d="M168 196q26 2 22-22" stroke={art.hair} strokeWidth={5} />
        <Circle cx={159} cy={192} r={19} stroke={art.hair} strokeWidth={5} />
        <Circle cx={159} cy={192} r={12} stroke={art.hair} strokeWidth={5} />
        <Path d="M128 170v-10M190 170v-10" stroke={color.primary} strokeWidth={13} />
        <Path d="M128 152v-5M190 152v-5" stroke={art.shelf} strokeWidth={8} strokeLinecap="butt" />
      </G>
    );
  }
  return (
    <G transform="rotate(10 160 190)">
      <Rect x={140} y={154} width={36} height={64} rx={7} fill={art.hair} />
      <Rect
        x={143}
        y={158}
        width={30}
        height={56}
        rx={4}
        fill={thing === 'dark' ? color.textMuted : art.screen}
      />
      {thing === 'cracked' ? (
        <Path d={PHONE_CRACKS} stroke={color.surface} strokeWidth={2.4} fill="none" />
      ) : thing === 'dark' ? (
        <Path
          d="M151 179l14 14M165 179l-14 14"
          stroke={color.surface}
          strokeWidth={4}
          strokeLinecap="round"
        />
      ) : (
        <Path
          d="M150 186l6 7 11-14"
          stroke={color.surface}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      )}
    </G>
  );
}

/** The shop behind them: the awning, and shelves with cases, a charger and boxes. */
function Shop({ shelves }: { readonly shelves: 'between' | 'sides' }): React.JSX.Element {
  const goods = (
    <G>
      <Rect x={128} y={116} width={84} height={6} rx={2} fill={art.shelf} />
      <Rect x={134} y={86} width={16} height={30} rx={4} fill={color.primary} />
      <Rect x={154} y={86} width={16} height={30} rx={4} fill={art.sun} />
      <Rect x={176} y={96} width={30} height={20} rx={2} fill={art.shirt} />
      <Rect x={128} y={168} width={84} height={6} rx={2} fill={art.shelf} />
      <Rect x={134} y={146} width={34} height={22} rx={2} fill={art.shelf} />
      <Rect x={174} y={138} width={14} height={30} rx={4} fill={art.uniformShade} />
      <Rect x={192} y={138} width={14} height={30} rx={4} fill={color.primary} />
    </G>
  );
  return (
    <>
      <Rect width={340} height={300} fill={art.sky} />
      {shelves === 'between' ? (
        goods
      ) : (
        <>
          <G transform="translate(-104 0)">{goods}</G>
          <G transform="translate(104 0)">{goods}</G>
        </>
      )}
      <Rect width={340} height={26} fill={color.primary} />
      {[0, 1, 2, 3, 4].map((index) => (
        <Path
          key={index}
          d={`M${index * 68} 26h68v14q0 20-34 20t-34-20Z`}
          fill={index % 2 === 0 ? art.sun : color.surface}
        />
      ))}
    </>
  );
}

const MIRROR = `matrix(-1 0 0 1 ${SCENE.width} 0)`;

export type LessonSceneKind =
  | 'receive'
  | 'claim'
  | 'handover'
  | 'sell'
  | 'count'
  | 'photograph'
  | 'mended'
  | 'approve'
  | 'spend'
  | 'delivery'
  | 'shelf'
  | 'request'
  | 'message'
  | 'clock'
  | 'pay'
  | 'calendar'
  | 'badge'
  | 'chart';

/** The picture a lesson opens on: the job going on at the counter, over and over. */
export function LessonPicture({ scene }: { readonly scene: LessonSceneKind }): React.JSX.Element {
  const breathe: Track = { at: [0, 0.5, 1], to: [0, -2, 0] };
  const brought = scene === 'receive' || scene === 'claim';
  const between = brought || scene === 'handover' || scene === 'sell';
  return (
    <>
      <Layer>
        <Shop shelves={between ? 'between' : 'sides'} />
      </Layer>
      <Layer y={breathe}>
        {between ? (
          <>
            <Customer
              happy={!brought}
              hair={scene === 'handover' || scene === 'claim' ? 'short' : 'bun'}
            />
            <Staff />
          </>
        ) : (
          <G transform="translate(-94 0)">
            <Staff />
          </G>
        )}
      </Layer>
      {between ? (
        <Handing
          thing={
            scene === 'receive'
              ? 'cracked'
              : scene === 'claim'
                ? 'dark'
                : scene === 'sell'
                  ? 'goods'
                  : 'whole'
          }
          fromStaff={!brought}
        />
      ) : null}
      <Layer>
        <Rect y={COUNTER} width={340} height={14} fill={art.wood} />
        <Rect y={COUNTER + 14} width={340} height={50} fill={art.woodShade} />
        <Rect x={20} y={262} width={140} height={38} fill={art.woodDeep} />
        <Rect x={180} y={262} width={140} height={38} fill={art.woodDeep} />
      </Layer>
      {scene === 'count' ? <Counting /> : null}
      {scene === 'photograph' ? <Photographing /> : null}
      {scene === 'mended' ? <Mended /> : null}
      {scene === 'approve' ? <Approving /> : null}
      {scene === 'spend' ? <Spending /> : null}
      {scene === 'delivery' ? <Delivery /> : null}
      {scene === 'shelf' ? <Shelving /> : null}
      {scene === 'request' ? <Requesting /> : null}
      {scene === 'message' ? <Requesting message /> : null}
      {scene === 'clock' ? <ClockingIn /> : null}
      {scene === 'pay' ? <Paying /> : null}
      {scene === 'calendar' ? <MarkingDay /> : null}
      {scene === 'badge' ? <Welcoming /> : null}
      {scene === 'chart' ? <Charting /> : null}
    </>
  );
}

/** Something passed over the counter: the giver's arm holds it out, the other's comes to meet it. */
function Handing({
  thing,
  fromStaff,
}: {
  readonly thing: Thing;
  readonly fromStaff: boolean;
}): React.JSX.Element {
  const slide = (from: number, to: number): Track => {
    // Drawn for the customer giving; the other way round is its mirror image.
    const way = fromStaff ? -1 : 1;
    return {
      at: [0, 0.15, 0.45, 0.8, 1],
      to: [from, from, to, to, from].map((x) => x * way),
      ease: 'both',
    };
  };
  const customer = { sleeve: art.shirtShade, skin: art.skin };
  const staff = { sleeve: art.uniformShade, skin: art.skinDeep };
  const [giver, taker] = fromStaff ? [staff, customer] : [customer, staff];
  const facing = fromStaff ? MIRROR : 'matrix(1 0 0 1 0 0)';
  return (
    <>
      <Layer x={slide(0, -8)}>
        <G transform={facing} strokeLinecap="round" strokeLinejoin="round" fill="none">
          <Path d="M228 200l-6 26" stroke={taker.sleeve} strokeWidth={24} />
          <Path d="M220 224l-22-2" stroke={taker.skin} strokeWidth={14} />
          <Path d="M198 222l-8-6M198 222l-10 2" stroke={taker.skin} strokeWidth={8} />
        </G>
      </Layer>
      <Layer x={slide(-16, 14)}>
        <G transform={facing}>
          <Held thing={thing} />
          <G strokeLinecap="round" fill="none">
            <Path d="M110 200l10 24" stroke={giver.sleeve} strokeWidth={24} />
            <Path d="M122 224l24-10" stroke={giver.skin} strokeWidth={14} />
            <Path d="M146 213l10-9M148 215l12-2" stroke={giver.skin} strokeWidth={8} />
          </G>
        </G>
      </Layer>
    </>
  );
}

/** Both arms of whoever stands in the middle, reaching down to the counter. */
function Arms(): React.JSX.Element {
  return (
    <G strokeLinecap="round" strokeLinejoin="round" fill="none">
      <Path d="M130 200l-10 24M210 200l10 24" stroke={art.uniformShade} strokeWidth={24} />
      <Path d="M121 226l20 10M219 226l-20 10" stroke={art.skinDeep} strokeWidth={14} />
    </G>
  );
}

const NOTES = [art.leaf, art.sun, art.screen] as const;

/** Notes dealt out of the open drawer onto three piles. */
function Counting(): React.JSX.Element {
  return (
    <>
      <Layer>
        <Rect x={76} y={244} width={188} height={56} rx={6} fill={art.hair} />
        <Rect x={82} y={250} width={176} height={50} rx={4} fill={art.uniformShade} />
        {NOTES.map((fill, index) => (
          <G key={fill} transform={`translate(${90 + index * 56} 0)`}>
            <Rect y={266} width={48} height={28} rx={3} fill={fill} />
            <Rect y={262} width={48} height={28} rx={3} fill={fill} stroke={color.surface} />
            <Circle cx={24} cy={276} r={7} fill={color.surface} />
          </G>
        ))}
        <Arms />
      </Layer>
      {NOTES.map((fill, index) => {
        const start = index * 0.28;
        const range = [start, start + 0.2, start + 0.27];
        return (
          <Layer
            key={fill}
            opacity={{
              at: [0, start + 0.01, start + 0.03, start + 0.25, start + 0.29, 1.01],
              to: [0, 0, 1, 1, 0, 0],
            }}
            y={{
              at: range,
              to: [-46, 0, 0],
              ease: 'out',
            }}
          >
            <G transform={`translate(${90 + index * 56} 0)`}>
              <Rect y={258} width={48} height={28} rx={3} fill={fill} stroke={color.surface} />
              <Circle cx={24} cy={272} r={7} fill={color.surface} />
            </G>
          </Layer>
        );
      })}
    </>
  );
}

/** The mat a phone lies on while it is worked on. */
function Mat(): React.JSX.Element {
  return <Rect x={84} y={242} width={172} height={52} rx={8} fill={art.leaf} />;
}

/** The cracked phone lies closed on the mat, and is photographed as it came in. */
function Photographing(): React.JSX.Element {
  const near: Track = {
    at: [0, 0.3, 0.6, 1],
    to: [-10, 0, 0, -10],
    ease: 'both',
  };
  const flash: Track = {
    at: [0, 0.4, 0.43, 0.55, 1],
    to: [0, 0, 0.9, 0, 0],
  };
  return (
    <>
      <Layer>
        <Mat />
        <Rect x={122} y={250} width={96} height={38} rx={7} fill={art.hair} />
        <Rect x={127} y={254} width={86} height={30} rx={4} fill={art.screen} />
        <Path
          d="M186 254l-8 11 8 6-10 13M178 265l-16 3-10-6M186 271l16 4"
          stroke={color.surface}
          strokeWidth={2.4}
          fill="none"
        />
      </Layer>
      <Layer opacity={flash}>
        <Path d="M152 222h36l44 72H108Z" fill={color.surface} />
      </Layer>
      <Layer y={near}>
        <Rect x={136} y={192} width={68} height={36} rx={7} fill={art.hair} />
        <Rect x={136} y={192} width={68} height={32} rx={7} fill={color.primary} />
        <Circle cx={170} cy={208} r={9} fill={art.hair} />
        <Circle cx={170} cy={208} r={4.5} fill={art.screen} />
        <Circle cx={188} cy={202} r={3} fill={art.sun} />
        <G strokeLinecap="round" fill="none">
          <Path d="M128 196l-8 22M212 196l8 22" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M121 220l17-6M219 220l-17-6" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
    </>
  );
}

/** Where a mended phone gleams, and when. */
const GLEAMS = [
  { x: 128, y: 186, at: 0.1 },
  { x: 216, y: 178, at: 0.35 },
  { x: 208, y: 236, at: 0.6 },
] as const;

/** The phone held up whole again, its screen lit. */
function Mended(): React.JSX.Element {
  const lift: Track = {
    at: [0, 0.4, 0.8, 1],
    to: [0, -6, 0, 0],
    ease: 'both',
  };
  return (
    <>
      <Layer>
        <Mat />
      </Layer>
      <Layer y={lift}>
        <Rect x={146} y={176} width={48} height={84} rx={8} fill={art.hair} />
        <Rect x={150} y={181} width={40} height={74} rx={5} fill={art.screen} />
        <Circle cx={170} cy={218} r={14} fill={color.surface} />
        <Path
          d="M163 218l5 6 9-11"
          stroke={art.leaf}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <G strokeLinecap="round" strokeLinejoin="round" fill="none">
          <Path d="M128 202l-8 26M212 202l8 26" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M121 232l22 6M219 232l-22 6" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      {GLEAMS.map(({ x, y, at }) => (
        <Layer
          key={at}
          opacity={{
            at: [0, at, at + 0.12, at + 0.3, 1],
            to: [0, 0, 1, 0, 0],
          }}
        >
          <Path d={`M${x} ${y - 13}q2 11 13 13-11 2-13 13-2-11-13-13 11-2 13-13Z`} fill={art.sun} />
        </Layer>
      ))}
    </>
  );
}

function Tick({ x, y, r = 12 }: { readonly x: number; readonly y: number; readonly r?: number }) {
  return (
    <G>
      <Circle cx={x} cy={y} r={r} fill={art.leaf} />
      <Path
        d={`M${x - r * 0.45} ${y}l${r * 0.35} ${r * 0.4} ${r * 0.6}-${r * 0.75}`}
        stroke={color.surface}
        strokeWidth={r * 0.28}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </G>
  );
}

/** Shows from `at` on, until the round ends. */
const from = (at: number): Track => ({
  at: [0, at, at + 0.06, 0.94, 1],
  to: [0, 0, 1, 1, 0],
});

/** A request on paper, and the tick that answers it. */
function Approving(): React.JSX.Element {
  const press: Track = {
    at: [0, 0.25, 0.4, 0.55, 1],
    to: [-14, -14, 0, -14, -14],
    ease: 'both',
  };
  return (
    <>
      <Layer>
        <Rect x={104} y={240} width={132} height={60} rx={4} fill={color.surface} />
        <Path
          d="M118 254h64M118 266h48M118 278h56"
          stroke={art.shelf}
          strokeWidth={5}
          strokeLinecap="round"
        />
      </Layer>
      <Layer opacity={from(0.38)}>
        <Tick x={208} y={268} r={18} />
      </Layer>
      <Layer>
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-10 24" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M121 226l12 14" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      <Layer y={press}>
        <Rect x={190} y={240} width={36} height={12} rx={3} fill={art.shirt} />
        <Rect x={202} y={222} width={12} height={20} rx={5} fill={art.shirtShade} />
        <G strokeLinecap="round" fill="none">
          <Path d="M210 200l10 16" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M219 220l-10 4" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
    </>
  );
}

/** A selfie at the door, and the clock on the wall that keeps the hour. */
function ClockingIn(): React.JSX.Element {
  const near: Track = { at: [0, 0.3, 0.6, 1], to: [6, 0, 0, 6], ease: 'both' };
  const flash: Track = { at: [0, 0.4, 0.43, 0.55, 1], to: [0, 0, 0.9, 0, 0] };
  return (
    <>
      <Layer>
        <Circle cx={270} cy={104} r={36} fill={color.primary} />
        <Circle cx={270} cy={104} r={29} fill={color.surface} />
        <Path
          d="M270 80v5M270 123v5M246 104h5M289 104h5"
          stroke={art.shelf}
          strokeWidth={4}
          strokeLinecap="round"
        />
        <Path
          d="M270 86v18l-11 13"
          stroke={art.uniformShade}
          strokeWidth={5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <G strokeLinecap="round" fill="none">
          <Path d="M210 200l10 24" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M219 226l-20 10" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      <Layer opacity={from(0.55)}>
        <Tick x={297} y={130} r={15} />
      </Layer>
      <Layer y={near}>
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-20 12" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M106 210l-14-26" stroke={art.skinDeep} strokeWidth={14} />
        </G>
        <Rect x={66} y={122} width={40} height={66} rx={7} fill={art.hair} />
        <Rect x={70} y={127} width={32} height={54} rx={4} fill={art.screen} />
        <Circle cx={86} cy={148} r={9} fill={art.skinDeep} />
        <Path d="M72 178q2-17 14-17t14 17Z" fill={color.primary} />
        <Path d="M77 146q1-9 9-9t9 9Z" fill={art.uniformShade} />
      </Layer>
      <Layer opacity={flash}>
        <Path d="M104 126l52-26v92l-52-10Z" fill={color.surface} />
      </Layer>
    </>
  );
}

/** Notes go into the envelope one after the other, and it is ticked. */
function Paying(): React.JSX.Element {
  return (
    <>
      {NOTES.map((fill, index) => {
        const start = index * 0.16;
        return (
          <Layer
            key={fill}
            opacity={{
              at: [0, start + 0.01, start + 0.04, start + 0.24, start + 0.26, 1],
              to: [0, 0, 1, 1, 0, 0],
            }}
            y={{ at: [0, start + 0.05, start + 0.24, 1], to: [-34, -34, 26, 26], ease: 'in' }}
          >
            <Rect x={142} y={214} width={56} height={32} rx={3} fill={fill} />
            <Circle cx={170} cy={230} r={8} fill={color.surface} />
          </Layer>
        );
      })}
      <Layer>
        <Rect x={126} y={240} width={88} height={56} rx={5} fill={color.surface} />
        <Path
          d="M128 243l42 27 42-27"
          stroke={art.shelf}
          strokeWidth={4}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-12 26M210 200l12 26" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M117 234l12 28M223 234l-12 28" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      <Layer opacity={from(0.62)}>
        <Tick x={208} y={286} r={14} />
      </Layer>
    </>
  );
}

/** The month on paper, and the day someone is away marked on it. */
function MarkingDay(): React.JSX.Element {
  const press: Track = { at: [0, 0.25, 0.4, 0.55, 1], to: [-14, -14, 0, -14, -14], ease: 'both' };
  return (
    <>
      <Layer>
        <Rect x={112} y={236} width={116} height={64} rx={5} fill={color.surface} />
        <Path d="M112 241q0-5 5-5h106q5 0 5 5v8H112Z" fill={art.shirt} />
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((day) => (
          <Rect
            key={day}
            x={121 + (day % 5) * 21}
            y={day < 5 ? 256 : 277}
            width={14}
            height={14}
            rx={3}
            fill={art.sky}
          />
        ))}
      </Layer>
      <Layer opacity={from(0.38)}>
        <Rect x={181} y={253} width={20} height={20} rx={5} fill={art.sun} />
        <Path
          d="M187 259l8 8M195 259l-8 8"
          stroke={art.uniformShade}
          strokeWidth={3}
          strokeLinecap="round"
        />
      </Layer>
      <Layer>
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-12 26" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M117 230l6 22" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      <Layer y={press}>
        <Path d="M192 262l4-12 14-18 8 6-14 18Z" fill={art.sun} />
        <G strokeLinecap="round" fill="none">
          <Path d="M210 200l14 16" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M224 222l-12 10" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
    </>
  );
}

/** Money leaves the counter, and its receipt stays. */
function Spending(): React.JSX.Element {
  const away: Track = {
    at: [0, 0.2, 0.6, 1],
    to: [0, 0, 130, 130],
    ease: 'in',
  };
  const fades: Track = {
    at: [0, 0.05, 0.45, 0.6, 1],
    to: [0, 1, 1, 0, 0],
  };
  return (
    <>
      <Layer>
        <Path d="M96 240h60v56l-10-6-10 6-10-6-10 6-10-6-10 6Z" fill={color.surface} />
        <Path
          d="M106 252h40M106 262h28M106 272h34"
          stroke={art.shelf}
          strokeWidth={4}
          strokeLinecap="round"
        />
      </Layer>
      <Layer opacity={from(0.55)}>
        <Tick x={152} y={284} />
      </Layer>
      <Layer opacity={fades} x={away}>
        <Rect x={178} y={246} width={64} height={36} rx={4} fill={art.leaf} />
        <Circle cx={210} cy={264} r={10} fill={color.surface} />
      </Layer>
      <Layer>
        <Arms />
      </Layer>
    </>
  );
}

const PARCELS = [
  { x: 98, y: 252 },
  { x: 176, y: 252 },
  { x: 137, y: 210 },
] as const;

function Parcel({ x, y }: { readonly x: number; readonly y: number }): React.JSX.Element {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Rect width={66} height={40} rx={3} fill={art.shirt} />
      <Rect x={27} width={12} height={40} fill={art.sun} />
      <Rect width={66} height={8} rx={3} fill={art.shirtShade} />
    </G>
  );
}

/** Boxes landing on the counter one by one. */
function Delivery(): React.JSX.Element {
  return (
    <>
      <Layer>
        <Arms />
      </Layer>
      {PARCELS.map((parcel, index) => {
        const start = 0.05 + index * 0.22;
        return (
          <Layer
            key={index}
            opacity={from(start)}
            y={{
              at: [0, start, start + 0.16, 1],
              to: [-70, -70, 0, 0],
              ease: 'in',
            }}
          >
            <Parcel {...parcel} />
          </Layer>
        );
      })}
    </>
  );
}

const COUNTED = [
  { x: 56, y: 126 },
  { x: 284, y: 126 },
  { x: 56, y: 182 },
  { x: 284, y: 182 },
] as const;

/** What stands on the shelves is counted, a tick each. */
function Shelving(): React.JSX.Element {
  return (
    <>
      <Layer>
        <Rect x={132} y={204} width={76} height={92} rx={6} fill={art.shirtShade} />
        <Rect x={139} y={214} width={62} height={76} rx={3} fill={color.surface} />
        <Rect x={156} y={199} width={28} height={12} rx={4} fill={art.hair} />
        <Path
          d="M162 230h30M162 246h30M162 262h30M162 278h30"
          stroke={art.shelf}
          strokeWidth={4}
          strokeLinecap="round"
        />
        <G strokeLinecap="round" fill="none">
          <Path d="M128 202l-8 26M212 202l8 26" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M121 232l12 8M219 232l-12 8" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      {COUNTED.map(({ x, y }, index) => (
        <Layer key={index} opacity={from(0.08 + index * 0.2)}>
          <Tick x={x} y={y - 18} r={14} />
          <Tick x={150} y={230 + index * 16} r={6} />
        </Layer>
      ))}
    </>
  );
}

/** What is wanted, sent off from the phone in a message. */
function Requesting({ message = false }: { readonly message?: boolean }): React.JSX.Element {
  const rise: Track = {
    at: [0, 0.15, 0.4, 0.7, 1],
    to: [40, 40, 0, 0, -50],
    ease: 'both',
  };
  const shows: Track = {
    at: [0, 0.15, 0.3, 0.75, 0.92, 1],
    to: [0, 0, 1, 1, 0, 0],
  };
  return (
    <>
      <Layer>
        {message ? null : (
          <>
            <Rect x={88} y={246} width={72} height={50} rx={4} fill={color.surface} />
            <Path
              d="M112 258h38M112 270h38M112 282h26"
              stroke={art.shelf}
              strokeWidth={4}
              strokeLinecap="round"
            />
            <Tick x={100} y={258} r={5} />
            <Tick x={100} y={270} r={5} />
            <Tick x={100} y={282} r={5} />
          </>
        )}
        <Rect x={190} y={206} width={44} height={74} rx={7} fill={art.hair} />
        <Rect x={195} y={212} width={34} height={60} rx={3} fill={art.screen} />
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-10 24" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M121 226l8 20" stroke={art.skinDeep} strokeWidth={14} />
          <Path d="M210 200l22 26" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M236 236l-6 16" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      <Layer opacity={shows} y={rise}>
        <Path
          d="M246 116h62q12 0 12 12v44q0 12-12 12h-44l-16 16v-16h-2q-12 0-12-12v-44q0-12 12-12Z"
          fill={art.leaf}
        />
        {message ? (
          <Path
            d="M252 136h50M252 150h50M252 164h30"
            stroke={color.surface}
            strokeWidth={6}
            strokeLinecap="round"
          />
        ) : (
          <>
            <Rect x={256} y={134} width={42} height={32} rx={3} fill={art.shirt} />
            <Rect x={272} y={134} width={10} height={32} fill={art.sun} />
          </>
        )}
      </Layer>
    </>
  );
}

/** A name badge for whoever starts tomorrow, their picture and name coming onto it. */
function Welcoming(): React.JSX.Element {
  const lift: Track = { at: [0, 0.4, 0.8, 1], to: [0, -6, 0, 0], ease: 'both' };
  return (
    <>
      <Layer y={lift}>
        <Path d="M154 206l16-20 16 20" stroke={art.shirt} strokeWidth={5} fill="none" />
        <Rect x={112} y={206} width={116} height={78} rx={8} fill={color.surface} />
        <Path d="M112 224v-10q0-8 8-8h100q8 0 8 8v10Z" fill={color.primary} />
        <Rect x={124} y={233} width={36} height={42} rx={4} fill={art.sky} />
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-20 28M210 200l20 28" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M106 236l8 14M234 236l-8 14" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      <Layer y={lift} opacity={from(0.2)}>
        <Path d="M127 275q0-16 15-16t15 16Z" fill={art.shirt} />
        <Circle cx={142} cy={249} r={9} fill={art.skin} />
        <Path d="M132 249q0-11 10-11t10 11q-10-7-20 0Z" fill={art.hair} />
      </Layer>
      <Layer y={lift} opacity={from(0.38)}>
        <Path d="M172 242h40M172 256h24" stroke={art.shelf} strokeWidth={6} strokeLinecap="round" />
      </Layer>
      <Layer y={lift} opacity={from(0.56)}>
        <Tick x={212} y={270} r={11} />
      </Layer>
    </>
  );
}

/** Five days of takings, as the bars stand. */
const DAYS = [16, 24, 21, 34, 46] as const;

/** A tablet whose bars come up one by one, and the arrow that follows them. */
function Charting(): React.JSX.Element {
  return (
    <>
      <Layer>
        <Rect x={92} y={206} width={156} height={86} rx={9} fill={art.hair} />
        <Rect x={98} y={212} width={144} height={74} rx={5} fill={color.surface} />
        <Path d="M108 277h124" stroke={art.shelf} strokeWidth={4} strokeLinecap="round" />
        <G strokeLinecap="round" fill="none">
          <Path d="M130 200l-30 24M210 200l30 24" stroke={art.uniformShade} strokeWidth={24} />
          <Path d="M94 232l2 18M246 232l-2 18" stroke={art.skinDeep} strokeWidth={14} />
        </G>
      </Layer>
      {DAYS.map((height, index) => {
        const start = 0.08 + index * 0.1;
        return (
          <Layer
            key={height}
            opacity={from(start)}
            y={{ at: [0, start, start + 0.1, 1], to: [12, 12, 0, 0], ease: 'out' }}
          >
            <Rect
              x={113 + index * 24}
              y={275 - height}
              width={17}
              height={height}
              rx={3}
              fill={index === DAYS.length - 1 ? art.leaf : color.primary}
            />
          </Layer>
        );
      })}
      <Layer opacity={from(0.64)}>
        <Path
          d="M112 246l28-10 22 6 24-16 20-6M194 215l14 3-5 13"
          stroke={art.sun}
          strokeWidth={5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Layer>
    </>
  );
}
