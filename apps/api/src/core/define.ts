import type { Provider, Type } from '@nestjs/common';

/** What one feature gives the engine, from its folder's `feature.ts`. See docs/ENGINE.md. */
export interface Feature {
  /** The folder's name. */
  id: string;
  /** Its HTTP routes. In order, so a fixed path can come before a pattern that would swallow it. */
  controllers?: Type[];
  providers?: Provider[];
  /**
   * Lets each workspace turn the feature off. Without it the feature is always on. While off, its routes
   * refuse and its pages hide, its data stays, and other features may still call its services.
   */
  optional?: {
    name: string;
    /** What an admin reads beside the switch. */
    about: string;
    /** New work can start switched off, so an update changes nothing until an admin asks for it. */
    startsOff?: boolean;
    /** On a hosted Trace, free for a workspace's first month, then it needs a licence. See docs/LICENCES.md. */
    paid?: boolean;
  };
}

export const defineFeature = (feature: Feature): Feature => feature;
