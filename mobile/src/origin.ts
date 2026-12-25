/**
 * The address the bundled page believes it is served from. Nothing is ever fetched from it
 * (.invalid never resolves), but the phone files the stories under it.
 *
 * DO NOT CHANGE: a different value loses access to every story already saved on users' phones.
 */
export const ORIGIN = 'https://app.fabula.invalid'
