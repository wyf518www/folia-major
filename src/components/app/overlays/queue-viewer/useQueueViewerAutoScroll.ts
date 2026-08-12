import { useLayoutEffect, useRef, useState } from 'react';
import type { QueueViewerScrollMode } from '../../../../types/queueViewer';

// src/components/app/overlays/queue-viewer/useQueueViewerAutoScroll.ts

export const QUEUE_VIEWER_SCROLL_GAP_PX = 8;

type QueueViewerScrollMetrics = {
    shouldScroll: boolean;
    overflowDistance: number;
    loopDistance: number;
};

export type QueueViewerScrollAnimation = {
    keyframes: number[];
    duration: number;
    duplicateContent: boolean;
};

export const getQueueViewerAutoScrollDuration = (distance: number, speed: number): number => (
    distance > 0 ? distance / Math.max(1, speed) : 0
);

// Builds a constant-speed Motion path for seamless looping or mirrored round trips.
export const getQueueViewerScrollAnimation = ({
    mode,
    mirrored,
    overflowDistance,
    loopDistance,
    speed,
}: {
    mode: QueueViewerScrollMode;
    mirrored: boolean;
    overflowDistance: number;
    loopDistance: number;
    speed: number;
}): QueueViewerScrollAnimation => {
    if (overflowDistance <= 0) {
        return { keyframes: [0], duration: 0, duplicateContent: false };
    }

    if (mode === 'ping-pong') {
        const edge = -overflowDistance;
        return {
            keyframes: mirrored ? [edge, 0, edge] : [0, edge, 0],
            duration: getQueueViewerAutoScrollDuration(overflowDistance, speed) * 2,
            duplicateContent: false,
        };
    }

    return {
        keyframes: mirrored
            ? [-(loopDistance + overflowDistance), -overflowDistance]
            : [0, -loopDistance],
        duration: getQueueViewerAutoScrollDuration(loopDistance, speed),
        duplicateContent: true,
    };
};

// Measures only on layout changes; the continuous movement stays in Framer Motion.
export const useQueueViewerAutoScroll = (measurementKey: string) => {
    const viewportRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLOListElement>(null);
    const [metrics, setMetrics] = useState<QueueViewerScrollMetrics>({
        shouldScroll: false,
        overflowDistance: 0,
        loopDistance: 0,
    });

    useLayoutEffect(() => {
        const viewport = viewportRef.current;
        const content = contentRef.current;
        if (!viewport || !content) {
            setMetrics(current => (
                current.shouldScroll || current.overflowDistance !== 0 || current.loopDistance !== 0
                    ? { shouldScroll: false, overflowDistance: 0, loopDistance: 0 }
                    : current
            ));
            return undefined;
        }

        const updateMetrics = () => {
            const contentHeight = content.getBoundingClientRect().height;
            const viewportHeight = viewport.getBoundingClientRect().height;
            const shouldScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;
            const overflowDistance = shouldScroll ? Math.ceil(contentHeight - viewportHeight) : 0;
            const loopDistance = shouldScroll ? Math.ceil(contentHeight + QUEUE_VIEWER_SCROLL_GAP_PX) : 0;
            setMetrics(current => (
                current.shouldScroll === shouldScroll
                    && current.overflowDistance === overflowDistance
                    && current.loopDistance === loopDistance
                    ? current
                    : { shouldScroll, overflowDistance, loopDistance }
            ));
        };

        updateMetrics();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', updateMetrics);
            return () => window.removeEventListener('resize', updateMetrics);
        }

        const observer = new ResizeObserver(updateMetrics);
        observer.observe(viewport);
        observer.observe(content);
        return () => observer.disconnect();
    }, [measurementKey]);

    return { viewportRef, contentRef, ...metrics };
};
