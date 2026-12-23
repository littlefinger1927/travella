"use client";

import { Component, type ReactNode } from "react";

/** One broken plan must never take the rest of the page down with it. */
export class PlanCardBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("A saved plan could not be shown", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
