// src/types/queueViewer.ts

export type QueueViewerScrollMode = 'ping-pong' | 'loop';

export interface QueueViewerLayoutConfig {
    showQueueList: boolean;
    showQueueListHeader: boolean;
    queueListMirrored: boolean;
    queueListScrollMode: QueueViewerScrollMode;
    queueListScrollSpeed: number;
    queueListWidth: number;
    queueListHeight: number;
    queueListPositionX: number;
    queueListPositionY: number;
    showNowPlayingCard: boolean;
    nowPlayingCardWidth: number;
    nowPlayingCardHeight: number;
    nowPlayingCardPositionX: number;
    nowPlayingCardPositionY: number;
}
