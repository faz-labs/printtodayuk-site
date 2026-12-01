'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  computeFlakeCount,
  computeGlobalWind,
  createSnowflake,
  resizeFlakePool,
  stepSnowflake,
  type Snowflake,
} from '@/lib/snowfall';

interface SpriteSet {
  bokeh: HTMLCanvasElement[];
  crisp: HTMLCanvasElement[];
  crystal: HTMLCanvasElement[];
}

function createSoftCircleSprite(size: number, innerAlpha: number, rimColor: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(255, 255, 255, ${innerAlpha})`);
  grad.addColorStop(0.45, `rgba(240, 249, 255, ${innerAlpha * 0.85})`);
  // Subtle icy-blue rim keeps snowflakes clearly visible over crisp white sections as well as dark headers
  grad.addColorStop(0.75, rimColor);
  grad.addColorStop(1, 'rgba(186, 230, 253, 0)');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(half, half, half, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}

function createCrystalSprite(size: number, variant: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const half = size / 2;
  const armLen = half * 0.72;

  // Soft outer icy halo for contrast on white backgrounds
  const glow = ctx.createRadialGradient(half, half, 0, half, half, half);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  glow.addColorStop(0.5, 'rgba(219, 234, 254, 0.45)');
  glow.addColorStop(0.85, 'rgba(147, 197, 253, 0.16)');
  glow.addColorStop(1, 'rgba(147, 197, 253, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(half, half, half, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(half, half);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.2, size * 0.042);

  // Subtle cool frost outline behind the arms so crystal detail reads on bright paper/product cards
  ctx.shadowColor = 'rgba(59, 130, 246, 0.35)';
  ctx.shadowBlur = size * 0.08;

  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((Math.PI / 3) * i);

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -armLen);
    ctx.stroke();

    const branch1Y = -armLen * 0.48;
    const branch1Len = armLen * 0.28;
    ctx.beginPath();
    ctx.moveTo(0, branch1Y);
    ctx.lineTo(-branch1Len, branch1Y - branch1Len * 0.7);
    ctx.moveTo(0, branch1Y);
    ctx.lineTo(branch1Len, branch1Y - branch1Len * 0.7);
    ctx.stroke();

    if (variant === 0) {
      const branch2Y = -armLen * 0.76;
      const branch2Len = armLen * 0.18;
      ctx.beginPath();
      ctx.moveTo(0, branch2Y);
      ctx.lineTo(-branch2Len, branch2Y - branch2Len * 0.75);
      ctx.moveTo(0, branch2Y);
      ctx.lineTo(branch2Len, branch2Y - branch2Len * 0.75);
      ctx.stroke();
    }

    ctx.restore();
  }

  ctx.restore();
  return canvas;
}

function buildSprites(): SpriteSet {
  return {
    bokeh: [
      createSoftCircleSprite(32, 0.72, 'rgba(147, 197, 253, 0.24)'),
      createSoftCircleSprite(32, 0.65, 'rgba(186, 230, 253, 0.22)'),
    ],
    crisp: [
      createSoftCircleSprite(36, 0.94, 'rgba(125, 185, 238, 0.32)'),
      createSoftCircleSprite(36, 0.9, 'rgba(147, 197, 253, 0.28)'),
    ],
    crystal: [createCrystalSprite(48, 0), createCrystalSprite(48, 1)],
  };
}

export function SnowfallOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    setMounted(true);

    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mediaQuery.matches);

    const handlePreferenceChange = (e: MediaQueryListEvent) => {
      setReducedMotion(e.matches);
    };

    mediaQuery.addEventListener('change', handlePreferenceChange);
    return () => mediaQuery.removeEventListener('change', handlePreferenceChange);
  }, []);

  useEffect(() => {
    if (!mounted || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sprites = buildSprites();

    let viewportW = window.innerWidth;
    let viewportH = window.innerHeight;

    const applyCanvasSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewportW = window.innerWidth;
      viewportH = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(viewportW * dpr));
      canvas.height = Math.max(1, Math.floor(viewportH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    applyCanvasSize();

    const initialCount = computeFlakeCount(viewportW, viewportH);
    let flakes: Snowflake[] = Array.from({ length: initialCount }, () =>
      createSnowflake(viewportW, viewportH, false)
    );

    let rafId = 0;
    let lastTimestamp = performance.now();
    let elapsedSec = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    const handleResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const prevW = viewportW;
        const prevH = viewportH;
        applyCanvasSize();
        flakes = resizeFlakePool(flakes, prevW, prevH, viewportW, viewportH);
      }, 120);
    };

    const drawFrame = (now: number) => {
      if (document.hidden) {
        lastTimestamp = now;
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }

      const dtSec = Math.min(Math.max((now - lastTimestamp) / 1000, 0), 0.05);
      lastTimestamp = now;
      elapsedSec += dtSec;

      const globalWind = computeGlobalWind(elapsedSec);
      ctx.clearRect(0, 0, viewportW, viewportH);

      for (let i = 0; i < flakes.length; i++) {
        const flake = flakes[i];
        stepSnowflake(flake, dtSec, globalWind, viewportW, viewportH, elapsedSec);

        const pool = sprites[flake.kind];
        const sprite = pool[flake.variant % pool.length];
        const drawSize = flake.radius * 2.2;

        ctx.globalAlpha = flake.opacity;
        if (flake.kind === 'crystal') {
          ctx.save();
          ctx.translate(flake.x, flake.y);
          ctx.rotate(flake.rotation);
          ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
          ctx.restore();
        } else {
          ctx.drawImage(
            sprite,
            flake.x - drawSize / 2,
            flake.y - drawSize / 2,
            drawSize,
            drawSize
          );
        }
      }

      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(drawFrame);
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        lastTimestamp = performance.now();
      }
    };

    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeTimer) clearTimeout(resizeTimer);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [mounted, reducedMotion]);

  if (!mounted || reducedMotion) {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[105] h-full w-full select-none"
    />
  );
}
