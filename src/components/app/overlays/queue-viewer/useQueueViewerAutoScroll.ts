import { useLayoutEffect, useRef, useState } from 'react';

// src/components/app/overlays/queue-viewer/useQueueViewerAutoScroll.ts

export const QUEUE_VIEWER_SCROLL_GAP_PX = 8;
const QUEUE_VIEWER_SCROLL_SPEED_PX_PER_SECOND = 18;
const QUEUE_VIEWER_MIN_SCROLL_DURATION_SECONDS = 10;

type QueueViewerScrollMetrics = {
    shouldScroll: boolean;
    distance: number;
};

export const getQueueViewerAutoScrollDuration = (distance: number): number => (
    Math.max(QUEUE_VIEWER_MIN_SCROLL_DURATION_SECONDS, distance / QUEUE_VIEWER_SCROLL_SPEED_PX_PER_SECOND)
);

// Measures only on layout changes; the continuous movement stays in Framer Motion.
export const useQueueViewerAutoScroll = (measurementKey: string) => {
    const viewportRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLOListElement>(null);
    const [metrics, setMetrics] = useState<QueueViewerScrollMetrics>({ shouldScroll: false, distance: 0 });

    useLayoutEffect(() => {
        const viewport = viewportRef.current;
        const content = contentRef.current;
        if (!viewport || !content) {
            setMetrics(current => (
                current.shouldScroll || current.distance !== 0
                    ? { shouldScroll: false, distance: 0 }
                    : current
            ));
            return undefined;
        }

        const updateMetrics = () => {
            const contentHeight = content.getBoundingClientRect().height;
            const viewportHeight = viewport.getBoundingClientRect().height;
            const shouldScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;
            const distance = shouldScroll ? Math.ceil(contentHeight + QUEUE_VIEWER_SCROLL_GAP_PX) : 0;
            setMetrics(current => (
                current.shouldScroll === shouldScroll && current.distance === distance
                    ? current
                    : { shouldScroll, distance }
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
