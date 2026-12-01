export type SnowflakeKind = 'bokeh' | 'crisp' | 'crystal';

export interface Snowflake {
  x: number;
  y: number;
  depth: number;
  radius: number;
  speedY: number;
  driftX: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  opacity: number;
  rotation: number;
  rotationSpeed: number;
  kind: SnowflakeKind;
  variant: number;
}

/**
 * Computes a responsive snowflake budget tuned for both mobile viewports (battery/readability)
 * and wide desktop screens.
 */
export function computeFlakeCount(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 0;
  }

  const areaEstimate = Math.round((width * height) / 14500);
  if (width < 768) {
    return Math.max(36, Math.min(56, areaEstimate + 14));
  }
  return Math.max(65, Math.min(120, areaEstimate + 18));
}

/**
 * Smooth organic wind curve (px/sec) so snowfall gently drifts and breathes like winter air.
 */
export function computeGlobalWind(elapsedSec: number): number {
  return Math.sin(elapsedSec * 0.22) * 14 + Math.cos(elapsedSec * 0.09) * 8;
}

/**
 * Spawns a snowflake with realistic depth-linked size, fall velocity, opacity, and rotational flutter.
 */
export function createSnowflake(
  width: number,
  height: number,
  spawnAtTop: boolean = false,
  rand: () => number = Math.random
): Snowflake {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);

  // Depth distribution biased slightly toward mid/far flakes for natural atmospheric perspective
  const raw = rand();
  const depth = 0.22 + Math.pow(raw, 1.15) * 0.78;

  let kind: SnowflakeKind = 'bokeh';
  if (depth > 0.78 && rand() < 0.55) {
    kind = 'crystal';
  } else if (depth >= 0.45) {
    kind = 'crisp';
  }

  const baseRadius =
    kind === 'crystal'
      ? 5.2 + depth * 3.8 + rand() * 1.6
      : 1.6 + depth * 3.6 + rand() * 1.1;

  const speedY = 22 + depth * 54 + rand() * 10;
  const driftX = (rand() - 0.5) * (6 + depth * 8);
  const swayAmp = 6 + depth * 15 + rand() * 6;
  const swayFreq = 0.55 + rand() * 0.95;
  const swayPhase = rand() * Math.PI * 2;
  const opacity = Math.min(0.88, 0.34 + depth * 0.46 + rand() * 0.08);
  const rotation = rand() * Math.PI * 2;
  const rotationSpeed = kind === 'crystal' ? (rand() - 0.5) * 0.85 : 0;
  const variant = Math.floor(rand() * 2);

  const margin = baseRadius + 16;
  const x = rand() * (safeWidth + margin * 2) - margin;
  const y = spawnAtTop
    ? -margin - rand() * Math.min(80, safeHeight * 0.15)
    : rand() * (safeHeight + margin * 2) - margin;

  return {
    x,
    y,
    depth,
    radius: baseRadius,
    speedY,
    driftX,
    swayAmp,
    swayFreq,
    swayPhase,
    opacity,
    rotation,
    rotationSpeed,
    kind,
    variant,
  };
}

/**
 * Advances a single snowflake by `dtSec` seconds and wraps seamlessly at viewport edges.
 */
export function stepSnowflake(
  flake: Snowflake,
  dtSec: number,
  globalWind: number,
  width: number,
  height: number,
  elapsedSec: number,
  rand: () => number = Math.random
): void {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const dt = Math.min(Math.max(dtSec, 0), 0.05);
  const margin = flake.radius + 16;

  const flutterX = Math.sin(elapsedSec * flake.swayFreq + flake.swayPhase) * flake.swayAmp;
  const windFactor = 0.4 + flake.depth * 0.65;

  flake.y += flake.speedY * dt;
  flake.x += (flake.driftX + globalWind * windFactor + flutterX) * dt;
  flake.rotation += flake.rotationSpeed * dt;

  // Respawn smoothly at the top once fallen below viewport
  if (flake.y > safeHeight + margin) {
    flake.y = -margin;
    flake.x = rand() * (safeWidth + margin * 2) - margin;
  }

  // Wrap horizontally so wind gusts never leave empty edges
  if (flake.x > safeWidth + margin) {
    flake.x = -margin;
  } else if (flake.x < -margin) {
    flake.x = safeWidth + margin;
  }
}

/**
 * Resizes an existing flake pool cleanly on viewport change or mobile orientation switch
 * without resetting active flakes back to the top.
 */
export function resizeFlakePool(
  current: Snowflake[],
  prevWidth: number,
  prevHeight: number,
  nextWidth: number,
  nextHeight: number,
  rand: () => number = Math.random
): Snowflake[] {
  const targetCount = computeFlakeCount(nextWidth, nextHeight);
  if (targetCount <= 0) return [];

  const scaleX = prevWidth > 0 && prevWidth !== nextWidth ? nextWidth / prevWidth : 1;

  const adjusted = current.slice(0, targetCount).map((flake) => {
    const margin = flake.radius + 16;
    const wrappedY =
      flake.y > nextHeight + margin ? flake.y % Math.max(1, nextHeight) : flake.y;
    return {
      ...flake,
      x: flake.x * scaleX,
      y: wrappedY,
    };
  });

  while (adjusted.length < targetCount) {
    adjusted.push(createSnowflake(nextWidth, nextHeight, false, rand));
  }

  return adjusted;
}
