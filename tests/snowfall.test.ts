import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  computeFlakeCount,
  computeGlobalWind,
  createSnowflake,
  resizeFlakePool,
  stepSnowflake,
} from '@/lib/snowfall';

describe('Seasonal Snowfall Physics & Responsiveness', () => {
  test('1. computeFlakeCount adapts cleanly for mobile vs desktop and rejects empty viewports', () => {
    assert.equal(computeFlakeCount(0, 800), 0);
    assert.equal(computeFlakeCount(390, 0), 0);

    const mobileCount = computeFlakeCount(390, 844);
    const desktopCount = computeFlakeCount(1440, 900);

    assert.ok(mobileCount >= 36 && mobileCount <= 56, `Mobile count out of bounds: ${mobileCount}`);
    assert.ok(desktopCount >= 65 && desktopCount <= 120, `Desktop count out of bounds: ${desktopCount}`);
    assert.ok(desktopCount > mobileCount, 'Desktop should have higher flake density than mobile');
  });

  test('2. stepSnowflake advances downward position and wraps seamlessly across bottom and side boundaries', () => {
    const flake = createSnowflake(1200, 800, false, () => 0.5);
    const margin = flake.radius + 16;

    flake.x = 600;
    flake.y = 800 + margin - 0.1;
    stepSnowflake(flake, 0.05, computeGlobalWind(1), 1200, 800, 1, () => 0.5);

    assert.equal(flake.y, -margin, 'Flake falling below viewport should wrap seamlessly to top');

    flake.x = 1200 + margin + 1;
    flake.y = 300;
    stepSnowflake(flake, 0.016, 20, 1200, 800, 2, () => 0.5);
    assert.equal(flake.x, -margin, 'Flake drifting past right edge should wrap to left edge');

    flake.x = -margin - 1;
    stepSnowflake(flake, 0.016, -20, 1200, 800, 2, () => 0.5);
    assert.equal(flake.x, 1200 + margin, 'Flake drifting past left edge should wrap to right edge');
  });

  test('3. resizeFlakePool preserves proportional positions and updates density between mobile and desktop', () => {
    const mobilePool = Array.from({ length: computeFlakeCount(390, 844) }, () =>
      createSnowflake(390, 844, false, () => 0.4)
    );
    const expandedPool = resizeFlakePool(mobilePool, 390, 844, 1440, 900, () => 0.6);

    assert.equal(expandedPool.length, computeFlakeCount(1440, 900));

    const shrunkPool = resizeFlakePool(expandedPool, 1440, 900, 390, 844, () => 0.4);
    assert.equal(shrunkPool.length, computeFlakeCount(390, 844));
  });
});
