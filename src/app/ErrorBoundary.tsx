import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/design/components';
import { logger } from '@/lib/logger';
import { en } from '@/i18n/en';

/** A mistake while drawing the screen would otherwise leave an empty window. Everything is saved as
 * the owner goes, so opening the app again is all it takes. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null };

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    logger.error('The screen could not be drawn', error, info.componentStack ?? '');
  }

  override render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <div role="alert" className="ds-crash">
        <p>{en.errors.screenFailed}</p>
        <Button variant="primary" onClick={() => window.location.reload()}>
          {en.errors.openAgain}
        </Button>
        <small>{this.state.message}</small>
      </div>
    );
  }
}
