import { useRef, useState } from 'react';
import { useMotionValueEvent, type MotionValue } from 'framer-motion';

// src/components/app/overlays/queue-viewer/useQueueViewerClock.ts

// Converts the continuous playback MotionValue into a low-frequency whole-second label.
export const useQueueViewerClock = (currentTime: MotionValue<number>): number => {
    const initialSecond = Math.max(0, Math.floor(currentTime.get()));
    const lastSecondRef = useRef(initialSecond);
    const [currentSecond, setCurrentSecond] = useState(initialSecond);

    useMotionValueEvent(currentTime, 'change', latest => {
        const nextSecond = Math.max(0, Math.floor(latest));
        if (nextSecond === lastSecondRef.current) return;
        lastSecondRef.current = nextSecond;
        setCurrentSecond(nextSecond);
    });

    return currentSecond;
};
