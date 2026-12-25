import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Icon } from '../icons';

/** Keeps a crash where it happened: this part says so, and the rest of Trace carries on. */
export class Boundary extends Component<{ what: string; onClose?: () => void; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${this.props.what} stopped working`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={`empty-state${this.props.onClose ? ' boundary-over' : ''}`} role="alert">
        <span className="empty-icon"><Icon name="warn" /></span>
        <h3>{this.props.what} stopped working</h3>
        <p className="meta">The rest of Trace still works. If it keeps happening, tell your admin what it says here: {error.message}</p>
        <p>
          <button onClick={() => this.setState({ error: null })}>Try again</button>{' '}
          {this.props.onClose && <button className="ghost" onClick={this.props.onClose}>Close</button>}
        </p>
      </div>
    );
  }
}
