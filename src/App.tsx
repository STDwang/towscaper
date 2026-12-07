import { useCallback, useEffect, useRef, useState } from 'react';
import { HudOverlay } from './components/HudOverlay';
import {
  DEFAULT_PALETTE_ID,
  WONDER_CATALOG,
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

  const [palette, setPalette] = useState<PaletteId>(DEFAULT_PALETTE_ID);
  const [toolMode, setToolMode] = useState<ToolMode>('build');
  const [muted, setMuted] = useState(false);
  const [photoMode, setPhotoMode] = useState(false);
  const [showPhotoHint, setShowPhotoHint] = useState(false);
  const [codexOpen, setCodexOpen] = useState(false);
  const [unlockedWonders, setUnlockedWonders] = useState<WonderId[]>([]);
  const [blockCount, setBlockCount] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [viewMode, setViewMode] = useState<'build' | 'tour'>('build');
  const [activeToast, setActiveToast] = useState<WonderMeta | null>(null);

  // Mount Three.js engine once in isolated sibling ref container so HUD state never rebuilds WebGL
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    document.body.dataset.state = 'playing';
    document.body.dataset.atmosphere = 'rain';
    document.body.style.backgroundColor = '#D8CBAA';

    const engine = new JiangnanEngine(mountEl, {
      onStatsChange: ({
        blockCount: count,
        unlockedWonders: wonders,
        canUndo: nextCanUndo,
        canRedo: nextCanRedo,
        undoCount: nextUndoCount,
        redoCount: nextRedoCount,
        viewMode: nextViewMode,
      }) => {
        setBlockCount(count);
        setUnlockedWonders(wonders);
        setCanUndo(nextCanUndo);
        setCanRedo(nextCanRedo);
        setUndoCount(nextUndoCount);
        setRedoCount(nextRedoCount);
        setViewMode(nextViewMode);
        document.body.dataset.blocks = String(count);
        document.body.dataset.wonders = String(wonders.length);
        document.body.dataset.canUndo = String(nextCanUndo);
        document.body.dataset.canRedo = String(nextCanRedo);
        document.body.dataset.undoCount = String(nextUndoCount);
        document.body.dataset.viewMode = nextViewMode;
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

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z, Escape, M
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey) {
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'z' && !e.shiftKey) {
          e.preventDefault();
          if (viewMode === 'build') {
            engineRef.current?.undo();
          }
          return;
        }
        if (keyLower === 'y' || (keyLower === 'z' && e.shiftKey)) {
          e.preventDefault();
          if (viewMode === 'build') {
            engineRef.current?.redo();
          }
          return;
        }
      }

      if (e.key === 'Escape') {
        if (photoMode) {
          setPhotoMode(false);
          engineRef.current?.setPhotoMode(false);
        } else if (viewMode === 'tour') {
          engineRef.current?.exitTourView();
        } else if (codexOpen) {
          setCodexOpen(false);
        }
      } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (viewMode === 'build') {
          e.preventDefault();
          engineRef.current?.resetCameraView();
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
  }, [photoMode, codexOpen, viewMode]);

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

  const handleToggleTour = useCallback(() => {
    setCodexOpen(false);
    if (viewMode === 'tour') {
      engineRef.current?.exitTourView();
    } else {
      engineRef.current?.enterTourView();
    }
  }, [viewMode]);

  const handleToggleCodex = useCallback(() => {
    setCodexOpen((prev) => !prev);
  }, []);

  const handleCloseCodex = useCallback(() => {
    setCodexOpen(false);
  }, []);

  const handleUndo = useCallback(() => {
    engineRef.current?.undo();
  }, []);

  const handleRedo = useCallback(() => {
    engineRef.current?.redo();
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
        palette={palette}
        toolMode={toolMode}
        muted={muted}
        photoMode={photoMode}
        showPhotoHint={showPhotoHint}
        codexOpen={codexOpen}
        unlockedWonders={unlockedWonders}
        blockCount={blockCount}
        canUndo={canUndo}
        canRedo={canRedo}
        undoCount={undoCount}
        redoCount={redoCount}
        viewMode={viewMode}
        activeToast={activeToast}
        onSelectPalette={handleSelectPalette}
        onSelectToolMode={handleSelectToolMode}
        onToggleMute={handleToggleMute}
        onEnterPhotoMode={handleEnterPhotoMode}
        onExitPhotoMode={handleExitPhotoMode}
        onToggleTour={handleToggleTour}
        onToggleCodex={handleToggleCodex}
        onCloseCodex={handleCloseCodex}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onRandomIsland={handleRandomIsland}
        onClearIsland={handleClearIsland}
      />
    </main>
  );
}
