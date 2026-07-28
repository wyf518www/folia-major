import React from 'react';
import FloatingPlayerControls from '../../FloatingPlayerControls';
import SearchWorkspace from '../search/SearchWorkspace';
import DevDebugOverlay from '../../DevDebugOverlay';
import type { AppOverlaysModel } from './buildAppOverlaysModel';
import QueueViewerOverlay from './queue-viewer/QueueViewerOverlay';
import QueueViewerOpenButton from './queue-viewer/QueueViewerOpenButton';

// Centralized app-level overlay renderer so App.tsx does not mount leaf overlays directly.
type AppOverlaysProps = {
    model: AppOverlaysModel;
};

const AppOverlays: React.FC<AppOverlaysProps> = ({ model }) => {
    const {
        searchOverlay,
        debugOverlay,
        floatingControls,
        queueViewer,
        queueViewerOpenButton,
    } = model;

    return (
        <>
            {searchOverlay && <SearchWorkspace {...searchOverlay} />}

            {debugOverlay && <DevDebugOverlay {...debugOverlay} />}

            {floatingControls && <FloatingPlayerControls {...floatingControls} />}

            {queueViewer && <QueueViewerOverlay {...queueViewer} />}

            {queueViewerOpenButton && <QueueViewerOpenButton {...queueViewerOpenButton} />}
        </>
    );
};

export default AppOverlays;
