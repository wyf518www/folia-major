import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import QueueViewerList, { type QueueViewerPalette } from '../../../src/components/app/overlays/queue-viewer/QueueViewerList';
import type { QueueViewerEntry } from '../../../src/components/app/overlays/queue-viewer/queueViewerModel';

// test/unit/queue-viewer/QueueViewerList.test.ts

const palette: QueueViewerPalette = {
    surface: '#111',
    surfaceStrong: '#222',
    border: '#333',
    text: '#fff',
    mutedText: '#aaa',
    accent: '#0ff',
    accentSoft: '#044',
    shadow: 'none',
};

const entry: QueueViewerEntry = {
    key: 'netease:1',
    song: {
        id: 1,
        name: 'First song',
        artists: [{ id: 1, name: 'Artist' }],
        album: { id: 1, name: 'Album' },
        durationMs: 180_000,
    },
    title: 'First song',
    artist: 'Artist',
    album: 'Album',
    requester: 'Viewer',
    isPlaying: true,
};

const renderList = (mirrored: boolean, showHeader = true) => renderToStaticMarkup(
    React.createElement(QueueViewerList, {
        entries: [entry],
        palette,
        title: 'Song Requests',
        countLabel: '1 active',
        emptyText: 'Empty',
        playingBadge: 'Playing',
        maxHeight: '560px',
        showHeader,
        mirrored,
        scrollMode: 'loop',
        scrollSpeed: 18,
    }),
);

describe('QueueViewerList', () => {
    it('moves the header below the fixed first song when vertically mirrored', () => {
        const normal = renderList(false);
        const mirrored = renderList(true);

        expect(normal.indexOf('<header')).toBeLessThan(normal.indexOf('First song'));
        expect(mirrored.indexOf('<header')).toBeGreaterThan(mirrored.indexOf('First song'));
    });

    it('does not render the list header when it is disabled', () => {
        expect(renderList(false, false)).not.toContain('<header');
    });

    it('removes the rear list frame and gives the foreground row the strong card surface', () => {
        const markup = renderList(false);
        const sectionTag = markup.match(/<section[^>]*>/)?.[0] || '';
        const rowTag = markup.match(/<li[^>]*>/)?.[0] || '';

        expect(sectionTag).not.toContain('background:');
        expect(sectionTag).not.toContain('border');
        expect(sectionTag).not.toContain('box-shadow:');
        expect(rowTag).toContain('background:#222');
        expect(rowTag).toContain('backdrop-blur-2xl');
    });
});
