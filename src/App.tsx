import { useCallback, useEffect, useRef, useState } from 'react';
import { HudOverlay } from './components/HudOverlay';
import {
  WONDER_CATALOG,
  type AtmosphereMode,
  type PaletteId,
  type ToolMode,
  type WonderId,
  type WonderMeta,
} from './game/types';
import { JiangnanEngine } from './scene/JiangnanEngine';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<JiangnanEngine | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const photoHintTimerRef = useRef<number | null>(null);

  const [atmosphere, setAtmosphere] = useState<AtmosphereMode>('rain');
  const [palette, setPalette] = useState<PaletteId>('ink');
  const [toolMode, setToolMode] = useState<ToolMode>('build');
  const [muted, setMuted] = useState(false);
  const [photoMode, setPhotoMode] = useState(false);
  const [showPhotoHint, setShowPhotoHint] = useState(false);
  const [codexOpen, setCodexOpen] = useState(false);
  const [unlockedWonders, setUnlockedWonders] = useState<WonderId[]>([]);
  const [blockCount, setBlockCount] = useState(0);
  const [activeToast, setActiveToast] = useState<WonderMeta | null>(null);

  // Mount Three.js engine once in isolated sibling ref container so HUD state never rebuilds WebGL
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';

    const engine = new JiangnanEngine(mountEl, {
      onStatsChange: ({ blockCount: count, unlockedWonders: wonders }) => {
        setBlockCount(count);
        setUnlockedWonders(wonders);
        document.body.dataset.blocks = String(count);
        document.body.dataset.wonders = String(wonders.length);
      },
      onWonderUnlock: (wonderId, wonders) => {
        setUnlockedWonders(wonders);
        const meta = WONDER_CATALOG.find((w) => w.id === wonderId) ?? null;
        if (meta) {
          setActiveToast(meta);
          if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = window.setTimeout(() => {
            setActiveToast(null);
          }, 3400);
        }
      },
    });
    engineRef.current = engine;

    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (photoHintTimerRef.current) window.clearTimeout(photoHintTimerRef.current);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Mirror atmosphere mode to body dataset for clean state & background fallback
  useEffect(() => {
    document.body.dataset.atmosphere = atmosphere;
    document.body.style.backgroundColor = atmosphere === 'lantern' ? '#121C2B' : '#D8E4E6';
  }, [atmosphere]);

  // Keyboard shortcuts: Escape exits Photo Mode / Codex, B/D switch Build/Demolish, M toggles mute
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (photoMode) {
          setPhotoMode(false);
          engineRef.current?.setPhotoMode(false);
        } else if (codexOpen) {
          setCodexOpen(false);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => {
          const next = !prev;
          engineRef.current?.setMuted(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photoMode, codexOpen]);

  const handleToggleAtmosphere = useCallback((mode: AtmosphereMode) => {
    setAtmosphere(mode);
    engineRef.current?.setAtmosphere(mode);
  }, []);

  const handleSelectPalette = useCallback((next: PaletteId) => {
    setPalette(next);
    engineRef.current?.setPalette(next);
  }, []);

  const handleSelectToolMode = useCallback((mode: ToolMode) => {
    setToolMode(mode);
    engineRef.current?.setToolMode(mode);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleEnterPhotoMode = useCallback(() => {
    setCodexOpen(false);
    setPhotoMode(true);
    setShowPhotoHint(true);
    engineRef.current?.setPhotoMode(true);
    if (photoHintTimerRef.current) window.clearTimeout(photoHintTimerRef.current);
    photoHintTimerRef.current = window.setTimeout(() => {
      setShowPhotoHint(false);
    }, 1800);
  }, []);

  const handleExitPhotoMode = useCallback(() => {
    setPhotoMode(false);
    setShowPhotoHint(false);
    engineRef.current?.setPhotoMode(false);
  }, []);

  const handleToggleCodex = useCallback(() => {
    setCodexOpen((prev) => !prev);
  }, []);

  const handleCloseCodex = useCallback(() => {
    setCodexOpen(false);
  }, []);

  const handleRandomIsland = useCallback(() => {
    engineRef.current?.generateRandomIsland();
  }, []);

  const handleClearIsland = useCallback(() => {
    engineRef.current?.clearIsland();
  }, []);

  return (
    <main className="relative h-full w-full overflow-hidden">
      {/* Isolated full-bleed WebGL canvas container (never reconciled by React HUD updates) */}
      <div
        ref={canvasMountRef}
        data-testid="jiangnan-canvas-container"
        className="fixed inset-0 h-full w-full"
      />

      {/* Minimalist Chinese HUD Overlay */}
      <HudOverlay
        atmosphere={atmosphere}
        palette={palette}
        toolMode={toolMode}
        muted={muted}
        photoMode={photoMode}
        showPhotoHint={showPhotoHint}
        codexOpen={codexOpen}
        unlockedWonders={unlockedWonders}
        blockCount={blockCount}
        activeToast={activeToast}
        onToggleAtmosphere={handleToggleAtmosphere}
        onSelectPalette={handleSelectPalette}
        onSelectToolMode={handleSelectToolMode}
        onToggleMute={handleToggleMute}
        onEnterPhotoMode={handleEnterPhotoMode}
        onExitPhotoMode={handleExitPhotoMode}
        onToggleCodex={handleToggleCodex}
        onCloseCodex={handleCloseCodex}
        onRandomIsland={handleRandomIsland}
        onClearIsland={handleClearIsland}
      />
    </main>
  );
}
