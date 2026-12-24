/// <reference types="vite/client" />
/// <reference types="unplugin-icons/types/react" />

import "react";

declare module "react" {
  interface HTMLAttributes<T> {
    /** On a `<template>`: the browser puts its content in a shadow root of the parent. */
    shadowrootmode?: "open" | "closed";
  }
}
