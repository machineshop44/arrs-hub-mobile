import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  /** Label for the recovery button (e.g. module name). */
  label?: string;
  onBack?: () => void;
};

type State = {
  error: Error | null;
};

/**
 * One boundary per screen so a throw in Ombi / Photo Dump cannot blank Home.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Screen error boundary:", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const label = this.props.label?.trim() || "this screen";
    return (
      <div className="page luna-page error-boundary-page" role="alert">
        <header className="luna-top">
          <button
            type="button"
            className="icon-btn"
            aria-label="Back"
            onClick={() => {
              this.reset();
              this.props.onBack?.();
            }}
          >
            ←
          </button>
          <h1>Something went wrong</h1>
          <span className="icon-btn" aria-hidden="true" />
        </header>
        <div className="error-boundary-body">
          <p className="err banner">
            {label} hit an unexpected error. You can go back or try again.
          </p>
          <p className="hint error-boundary-detail">{error.message || String(error)}</p>
          <div className="arr-item-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                this.reset();
                this.props.onBack?.();
              }}
            >
              Back
            </button>
            <button type="button" className="btn primary" onClick={this.reset}>
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  }
}
