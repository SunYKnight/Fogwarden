import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMap } from '@/core/model';
import { HeightField } from '@/core/terrain/heightfield';
import { useEditorStore } from './editorStore';

function openSmallMap() {
  const map = createMap({ name: 'm', image: null, squaresX: 2, squaresY: 2, pxPerSquare: 70 });
  useEditorStore.getState().open(map);
}

function stroke(index: number, height: number) {
  const editor = useEditorStore.getState();
  editor.beginTerrainStroke();
  editor.terrain!.data[index] = height;
  editor.terrainChanged();
  editor.endTerrainStroke('Raise');
}

describe('editor history', () => {
  beforeEach(openSmallMap);

  it('undoes and redoes sculpt strokes', () => {
    stroke(5, 3);
    stroke(5, 8);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().terrain!.data[5]).toBe(3);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().terrain!.data[5]).toBe(0);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().terrain!.data[5]).toBe(3);
  });

  it('restores sculpted heights when a later terrain replacement is undone', () => {
    stroke(5, 4);
    const grid = { ...useEditorStore.getState().map!.grid, squaresX: 3 };
    const resized = HeightField.empty(grid, 4);
    useEditorStore.getState().replaceTerrain('Resize', resized, (d) => void (d.grid.squaresX = 3));
    expect(useEditorStore.getState().terrain!.cols).toBe(13);

    useEditorStore.getState().undo();
    const terrain = useEditorStore.getState().terrain!;
    expect(terrain.cols).toBe(9);
    expect(terrain.data[5]).toBe(4);
    expect(useEditorStore.getState().map!.grid.squaresX).toBe(2);
  });

  it('restores the terrain size of a flat map when a new square size is undone', () => {
    const size = () => [useEditorStore.getState().terrain!.widthFt, useEditorStore.getState().map!.grid.feetPerSquare];
    const grid = { ...useEditorStore.getState().map!.grid, feetPerSquare: 10 };
    useEditorStore
      .getState()
      .replaceTerrain('Feet per square', HeightField.empty(grid, 4), (d) => void (d.grid.feetPerSquare = 10));
    expect(size()).toEqual([20, 10]);
    useEditorStore.getState().undo();
    expect(size()).toEqual([10, 5]);
    useEditorStore.getState().redo();
    expect(size()).toEqual([20, 10]);
  });

  it('keeps the live heights when the undone step only changed the square size', () => {
    const resize = (feetPerSquare: number) => {
      const { terrain, map, replaceTerrain } = useEditorStore.getState();
      const next = new HeightField(terrain!.cols, terrain!.rows, feetPerSquare / 4, terrain!.data.slice());
      expect(map!.grid.feetPerSquare).not.toBe(feetPerSquare);
      replaceTerrain('Feet per square', next, (d) => void (d.grid.feetPerSquare = feetPerSquare));
    };
    resize(10);
    stroke(5, 4);
    resize(20);
    for (let i = 0; i < 3; i++) useEditorStore.getState().undo();
    expect(useEditorStore.getState().terrain!.widthFt).toBe(10);
    expect(useEditorStore.getState().terrain!.data[5]).toBe(0);
  });

  it('keeps sculpted heights when an edit that touches no terrain is undone', () => {
    stroke(5, 4);
    useEditorStore.getState().edit('Rename', (d) => void (d.name = 'renamed'));
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().terrain!.data[5]).toBe(4);
  });

  it('ignores undo and redo while a brush stroke is drawn', () => {
    const grid = { ...useEditorStore.getState().map!.grid, squaresX: 3 };
    useEditorStore.getState().replaceTerrain('Resize', HeightField.empty(grid, 4), (d) => void (d.grid.squaresX = 3));
    const editor = useEditorStore.getState();
    editor.beginTerrainStroke();
    editor.undo();
    editor.terrain!.data[5] = 7;
    editor.endTerrainStroke('Raise');
    expect(useEditorStore.getState().terrain!.cols).toBe(13);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().terrain!.data[5]).toBe(0);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().terrain!.cols).toBe(9);
  });

  it('clears the redo branch after a new edit', () => {
    useEditorStore.getState().edit('Rename', (d) => void (d.name = 'a'));
    useEditorStore.getState().undo();
    useEditorStore.getState().edit('Rename', (d) => void (d.name = 'b'));
    expect(useEditorStore.getState().canRedo).toBe(false);
  });

  describe('repeated edits', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function setOpacity(opacity: number): void {
      useEditorStore.getState().edit('Grid opacity', (d) => void (d.grid.opacity = opacity));
    }

    it('joins quick edits of the same field into one undo step', () => {
      const before = useEditorStore.getState().map!.grid.opacity;
      setOpacity(0.1);
      vi.advanceTimersByTime(300);
      setOpacity(0.2);
      vi.advanceTimersByTime(300);
      setOpacity(0.3);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().map!.grid.opacity).toBe(before);
      expect(useEditorStore.getState().canUndo).toBe(false);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().map!.grid.opacity).toBe(0.3);
    });

    it('keeps separate steps after a pause, for other fields and after an undo', () => {
      setOpacity(0.1);
      vi.advanceTimersByTime(1500);
      setOpacity(0.2);
      useEditorStore.getState().edit('Grid opacity', (d) => void (d.name = 'renamed'));
      useEditorStore.getState().undo();
      setOpacity(0.4);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().map!.grid.opacity).toBe(0.2);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().map!.grid.opacity).toBe(0.1);
    });
  });

  it('keeps counting revisions when another map opens', () => {
    useEditorStore.getState().edit('Rename', (d) => void (d.name = 'a'));
    const revision = useEditorStore.getState().revision;
    openSmallMap();
    expect(useEditorStore.getState().revision).toBe(revision);
    expect(useEditorStore.getState().savedRevision).toBe(revision);
    useEditorStore.getState().edit('Rename', (d) => void (d.name = 'b'));
    useEditorStore.getState().markSaved(revision);
    expect(useEditorStore.getState().savedRevision).not.toBe(useEditorStore.getState().revision);
  });

  it('saves the live terrain, not the heights stored at open time', () => {
    stroke(2, 6);
    const saved = HeightField.fromMap(useEditorStore.getState().snapshot());
    expect(saved.data[2]).toBe(6);
  });
});

describe('step hints', () => {
  it('shows a step hint until the step is left, also when a tool shortcut leaves it', () => {
    useEditorStore.setState({
      step: 'ground',
      helpSeen: { ground: false, walls: false, areas: false, objects: false },
    });
    useEditorStore.getState().setStep('ground');
    expect(useEditorStore.getState().helpSeen.ground).toBe(false);
    useEditorStore.getState().setTool('wall', 'walls');
    useEditorStore.getState().setStep('areas');
    expect(useEditorStore.getState().helpSeen).toEqual({ ground: true, walls: true, areas: false, objects: false });
  });
});
