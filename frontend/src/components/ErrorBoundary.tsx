import React from 'react';
import { AlertTriangle, RefreshCw, Home, RotateCcw } from 'lucide-react';
import { reportClientError } from '../utils/telemetry';
import { isChunkLoadError } from '../utils/lazyWithRetry';
import { clearFirestoreCacheAndReload, isFirestoreAssertionError } from '../lib/firebase';

interface Props {
  children: React.ReactNode;
  inline?: boolean;
}

interface State {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
  isFirestoreError: boolean;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false, isFirestoreError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected interface error occurred.',
      isChunkError: isChunkLoadError(error),
      isFirestoreError: isFirestoreAssertionError(error),
    };
  }

  componentDidCatch(error: Error) {
    console.error('Uncaught UI error:', error);
    try {
      reportClientError('RENDER_CRASH', error?.message || 'React ErrorBoundary triggered');
    } catch {
      // Never allow telemetry failure to break ErrorBoundary rendering
    }
  }

  handleReload = () => {
    try {
      sessionStorage.removeItem('last_chunk_reload');
    } catch {
      // ignore
    }
    if (this.state.isFirestoreError) {
      void clearFirestoreCacheAndReload();
      return;
    }
    window.location.reload();
  };

  handleRetry = () => {
    if (this.state.isFirestoreError) {
      void clearFirestoreCacheAndReload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '', isChunkError: false, isFirestoreError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const containerClass = this.props.inline
      ? 'min-h-[70vh] flex items-center justify-center p-4'
      : 'min-h-screen flex items-center justify-center bg-slate-50 p-4';

    return (
      <div className={containerClass}>
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-lg p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            <AlertTriangle size={24} />
          </div>
          <h1 className="text-lg font-black text-slate-900">
            {this.state.isChunkError
              ? 'Connection or Update Needed'
              : this.state.isFirestoreError
                ? 'Local Sync Cache Needs Reset'
                : 'Something went wrong'}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            {this.state.isChunkError
              ? 'This screen could not load because your mobile connection dropped or a newer version of MsikaFlo is available. Your saved data and queued offline transactions remain safe.'
              : this.state.isFirestoreError
                ? 'The local cloud sync cache entered an unexpected state. Reloading will refresh the cache safely—your saved data and queued offline transactions remain safe.'
                : 'MsikaFlo encountered an unexpected error on this screen. Your saved data and queued offline transactions remain safe.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Reload Page</span>
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Try Again</span>
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = '/';
              }}
              className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Home size={14} />
              <span>Go Home</span>
            </button>
          </div>
          {this.state.errorMessage && (
            <details className="text-left pt-2 border-t border-slate-100">
              <summary className="text-[11px] font-semibold text-slate-400 cursor-pointer select-none">
                Technical details
              </summary>
              <p className="mt-1.5 text-[11px] font-mono text-slate-500 bg-slate-50 rounded-lg p-2 break-words">
                {this.state.errorMessage.slice(0, 240)}
              </p>
            </details>
          )}
        </div>
      </div>
    );
  }
}
