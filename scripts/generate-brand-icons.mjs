#!/usr/bin/env node
// Regenerates the real product-mark assets used by the app and the landing site.
//
//   npm install --no-save simple-icons && node scripts/generate-brand-icons.mjs
//
// Writes:
//   lib/brand-icons.ts  — path data for the React <BrandIcon> component
//   landing/brands.js   — an SVG <symbol> sprite for the static marketing pages
//
// simple-icons is a build-time-only dependency on purpose: the extracted path
// data is committed, so the shipped app has no runtime dependency and works
// entirely offline.
//
// Slack and OpenAI had their marks withdrawn from Simple Icons, so they are not
// in SPEC; since 2026-12-11 (the owner's request for the connectors' real logos)
// they are in MANUAL_MARKS, extracted from each vendor's own published SVG, never
// redrawn. Canva is still absent: its brand terms allow its logo only with
// written permission, so it stays a lettermark until that is settled.

import { writeFileSync } from "node:fs"
import * as si from "simple-icons"

// Marks not (yet) in the Simple Icons dataset. Still a REAL mark, not a
// hand-drawn approximation: each path is traced (potrace, from the vendor's
// own hosted transparent PNG/ICO — antigravity.google's own
// /assets/image/antigravity-logo.png and /favicon.ico, fetched 2026-08-09),
// normalized into the same 24x24 grid as the Simple Icons entries above. The
// official mark is a blue→green→orange gradient; this component only ever
// renders a flat fill, so `hex` is the dominant colour sampled from the mark
// itself (the legs, its largest area) rather than an invented value — it
// lands on the same Google Blue already used for every other Google mark
// here, which also keeps the family visually consistent.
const MANUAL_MARKS = [
  {
    id: "google-antigravity",
    title: "Google Antigravity",
    hex: "#4285f4",
    onDark: "#8ab4f8",
    path: "M11.32 1c-0.03 0.02 -0.12 0.05 -0.19 0.06 -0.19 0.03 -0.53 0.13 -0.66 0.2 -0.06 0.03 -0.13 0.06 -0.14 0.06 -0.07 0 -0.6 0.34 -0.89 0.57 -0.17 0.14 -0.39 0.34 -0.49 0.45 -0.1 0.11 -0.23 0.26 -0.28 0.32 -0.13 0.14 -0.46 0.62 -0.62 0.89 -0.03 0.06 -0.09 0.16 -0.13 0.22 -0.11 0.19 -0.54 1.06 -0.63 1.27 -0.04 0.11 -0.1 0.25 -0.14 0.31 -0.03 0.06 -0.06 0.13 -0.06 0.15 0 0.02 -0.03 0.09 -0.06 0.15 -0.03 0.06 -0.06 0.13 -0.06 0.16 0 0.02 -0.03 0.1 -0.06 0.16 -0.03 0.06 -0.06 0.13 -0.06 0.15 0 0.02 -0.02 0.08 -0.04 0.14 -0.05 0.1 -0.15 0.38 -0.21 0.59 -0.02 0.07 -0.06 0.18 -0.08 0.24 -0.1 0.28 -0.15 0.42 -0.21 0.63 -0.04 0.12 -0.08 0.26 -0.1 0.32 -0.01 0.05 -0.04 0.14 -0.06 0.2 -0.01 0.06 -0.05 0.19 -0.08 0.3 -0.06 0.2 -0.13 0.43 -0.23 0.79 -0.03 0.11 -0.09 0.32 -0.13 0.45 -0.07 0.28 -0.15 0.54 -0.24 0.84 -0.04 0.11 -0.06 0.22 -0.06 0.24 0 0.01 -0.03 0.12 -0.06 0.24 -0.07 0.23 -0.15 0.51 -0.24 0.83 -0.03 0.11 -0.08 0.29 -0.11 0.4 -0.22 0.76 -0.4 1.36 -0.49 1.62 -0.03 0.09 -0.06 0.18 -0.06 0.21 0 0.03 -0.03 0.1 -0.06 0.17 -0.03 0.07 -0.06 0.14 -0.06 0.17 0 0.03 -0.02 0.1 -0.05 0.16 -0.03 0.06 -0.07 0.17 -0.09 0.25 -0.05 0.16 -0.1 0.31 -0.16 0.45 -0.02 0.06 -0.05 0.14 -0.07 0.2 -0.01 0.05 -0.06 0.18 -0.1 0.3 -0.04 0.11 -0.1 0.26 -0.12 0.33 -0.02 0.07 -0.06 0.16 -0.08 0.21 -0.02 0.05 -0.07 0.16 -0.1 0.24 -0.2 0.5 -0.71 1.6 -0.87 1.88 -0.3 0.52 -0.55 0.92 -0.66 1.08 -0.17 0.25 -0.44 0.61 -0.49 0.66 -0.02 0.02 -0.12 0.14 -0.22 0.25 -0.1 0.11 -0.34 0.38 -0.54 0.58 -0.37 0.39 -0.6 0.71 -0.65 0.89 -0.01 0.06 -0.05 0.11 -0.07 0.12 -0.03 0.01 -0.04 0.07 -0.04 0.27l0 0.25 0.15 0.15c0.08 0.08 0.16 0.15 0.19 0.15 0.03 0 0.08 0.03 0.12 0.06 0.07 0.05 0.12 0.06 0.47 0.06 0.31 0 0.4 -0.01 0.44 -0.04 0.03 -0.02 0.08 -0.05 0.13 -0.06 0.04 -0.01 0.12 -0.03 0.17 -0.05 0.27 -0.1 0.28 -0.1 0.63 -0.33 0.87 -0.58 1.84 -1.48 2.52 -2.32 0.49 -0.62 1.01 -1.35 1.2 -1.68 0.03 -0.04 0.07 -0.12 0.1 -0.17 0.03 -0.05 0.09 -0.14 0.12 -0.2 0.03 -0.06 0.08 -0.14 0.11 -0.19 0.03 -0.04 0.16 -0.28 0.31 -0.52 0.14 -0.24 0.28 -0.49 0.32 -0.55 0.03 -0.06 0.08 -0.14 0.1 -0.19 0.02 -0.04 0.07 -0.13 0.11 -0.2 0.04 -0.07 0.09 -0.15 0.11 -0.2 0.02 -0.04 0.1 -0.17 0.17 -0.28 0.07 -0.12 0.16 -0.26 0.2 -0.32 0.03 -0.06 0.08 -0.14 0.11 -0.18 0.22 -0.34 0.29 -0.44 0.44 -0.65 0.34 -0.46 0.68 -0.83 1.11 -1.17 0.29 -0.24 0.39 -0.3 0.73 -0.47 0.32 -0.16 0.38 -0.18 0.61 -0.25 0.49 -0.14 0.69 -0.17 1.33 -0.17 0.53 0 0.66 0.01 0.96 0.07 0.19 0.04 0.38 0.09 0.43 0.11 0.04 0.02 0.1 0.04 0.13 0.04 0.07 0 0.62 0.27 0.83 0.41 0.41 0.28 0.45 0.31 0.83 0.7 0.37 0.38 0.74 0.86 1.14 1.51 0.06 0.09 0.14 0.23 0.2 0.31 0.05 0.08 0.12 0.19 0.15 0.24 0.03 0.05 0.08 0.14 0.12 0.21 0.04 0.07 0.09 0.16 0.12 0.21 0.03 0.05 0.08 0.14 0.12 0.21 0.04 0.07 0.09 0.15 0.11 0.18 0.01 0.03 0.06 0.11 0.1 0.17 0.04 0.06 0.15 0.26 0.26 0.44 0.11 0.19 0.22 0.37 0.25 0.41 0.03 0.04 0.08 0.13 0.11 0.19 0.03 0.06 0.08 0.13 0.1 0.16 0.02 0.03 0.09 0.15 0.16 0.26 0.07 0.11 0.17 0.26 0.22 0.33 0.05 0.07 0.13 0.2 0.18 0.27 0.25 0.38 0.65 0.89 1.02 1.3 0.67 0.77 1.48 1.47 2.24 1.99 0.26 0.17 0.55 0.31 0.75 0.34 0.09 0.02 0.2 0.05 0.23 0.07 0.08 0.05 0.47 0.06 0.5 0.01 0.01 -0.01 0.09 -0.05 0.17 -0.07 0.2 -0.06 0.35 -0.16 0.4 -0.26 0.02 -0.04 0.06 -0.1 0.09 -0.12 0.04 -0.03 0.05 -0.1 0.05 -0.26 0 -0.18 -0.01 -0.23 -0.06 -0.28 -0.03 -0.03 -0.06 -0.08 -0.06 -0.11 0 -0.14 -0.31 -0.54 -0.78 -1.03 -0.42 -0.43 -0.91 -1.05 -1.12 -1.4 -0.01 -0.03 -0.08 -0.13 -0.14 -0.22 -0.06 -0.09 -0.19 -0.32 -0.29 -0.49 -0.1 -0.18 -0.2 -0.36 -0.23 -0.4 -0.08 -0.15 -0.46 -0.94 -0.6 -1.24 -0.04 -0.1 -0.17 -0.4 -0.26 -0.63 -0.03 -0.08 -0.09 -0.21 -0.12 -0.28 -0.03 -0.07 -0.06 -0.15 -0.06 -0.18 0 -0.03 -0.02 -0.08 -0.04 -0.11 -0.02 -0.03 -0.06 -0.13 -0.09 -0.21 -0.02 -0.08 -0.08 -0.25 -0.13 -0.36 -0.04 -0.12 -0.1 -0.27 -0.12 -0.34 -0.02 -0.07 -0.06 -0.18 -0.08 -0.24 -0.1 -0.27 -0.15 -0.42 -0.21 -0.63 -0.04 -0.12 -0.09 -0.3 -0.12 -0.39 -0.07 -0.21 -0.16 -0.53 -0.24 -0.81 -0.04 -0.12 -0.09 -0.31 -0.12 -0.42 -0.13 -0.44 -0.17 -0.6 -0.23 -0.82 -0.08 -0.29 -0.16 -0.59 -0.24 -0.85 -0.03 -0.11 -0.08 -0.3 -0.12 -0.43 -0.04 -0.13 -0.09 -0.34 -0.13 -0.45 -0.03 -0.12 -0.08 -0.3 -0.11 -0.4 -0.03 -0.11 -0.08 -0.3 -0.12 -0.42 -0.04 -0.12 -0.09 -0.32 -0.13 -0.43 -0.03 -0.12 -0.07 -0.25 -0.09 -0.3 -0.02 -0.05 -0.04 -0.14 -0.06 -0.21 -0.02 -0.07 -0.05 -0.19 -0.08 -0.27 -0.03 -0.08 -0.06 -0.18 -0.07 -0.22 -0.01 -0.04 -0.04 -0.14 -0.07 -0.22 -0.03 -0.08 -0.07 -0.22 -0.1 -0.3 -0.03 -0.08 -0.07 -0.22 -0.1 -0.3 -0.03 -0.08 -0.06 -0.19 -0.08 -0.24 -0.04 -0.15 -0.15 -0.44 -0.2 -0.55 -0.02 -0.05 -0.04 -0.11 -0.04 -0.13 0 -0.02 -0.03 -0.09 -0.06 -0.16 -0.03 -0.07 -0.09 -0.2 -0.12 -0.29 -0.04 -0.09 -0.09 -0.22 -0.12 -0.29 -0.03 -0.07 -0.06 -0.13 -0.06 -0.14 0 -0.02 -0.18 -0.4 -0.33 -0.71 -0.72 -1.46 -1.61 -2.48 -2.58 -2.96 -0.4 -0.2 -0.74 -0.32 -0.89 -0.32 -0.04 0 -0.14 -0.03 -0.2 -0.06 -0.11 -0.05 -0.18 -0.06 -0.77 -0.06 -0.52 0 -0.66 0.01 -0.71 0.04z",
  },
  {
    // Kiro publishes a real SVG (kiro.dev/icon.svg), so this is EXTRACTED, not
    // traced — no potrace, no approximation, the vendor's own curves scaled
    // 1200 -> 24 with `svgpath` (installed --no-save for the regeneration,
    // same rule as simple-icons). Two things to know if this is ever redone:
    // the file's first <path> is the <mask>'s own rectangle and must be
    // dropped (including it renders a white box behind the ghost — caught by
    // rendering it, not by reading it), and the two eyes are separate
    // subpaths that only punch through with `fillRule: "evenodd"`.
    // `hex` is the official artwork's own background fill.
    id: "kiro",
    title: "Kiro",
    hex: "#9046ff",
    onDark: "#b98cff",
    fillRule: "evenodd",
    path: "M7.9711 16.3783C6.3263 20.0206 9.8295 20.9348 12.4134 18.8031 13.1737 21.1932 16.021 19.4095 17.0447 17.5559 19.2957 13.4713 18.3864 9.3071 18.1528 8.4475 16.5527 2.5889 8.5525 2.5789 7.176 8.4773 6.853 9.5109 6.848 10.6836 6.6692 11.901 6.5797 12.5172 6.5101 12.9098 6.2766 13.5557 6.1375 13.9285 5.9536 14.2564 5.6555 14.8129 5.1983 15.6776 5.3921 17.3423 7.7574 16.4777L7.981 16.3783H7.9711Z M12.7225 10.9871C12.0666 10.9871 11.9672 10.2019 11.9672 9.7348 11.9672 9.3125 12.0417 8.9795 12.1859 8.7659 12.3101 8.577 12.4939 8.4826 12.7225 8.4826 12.9511 8.4826 13.1498 8.577 13.2889 8.7708 13.448 8.9895 13.5325 9.3224 13.5325 9.7348 13.5325 10.52 13.2294 10.9871 12.7275 10.9871H12.7225Z M15.4248 10.9871C14.7689 10.9871 14.6695 10.2019 14.6695 9.7348 14.6695 9.3125 14.7441 8.9795 14.8882 8.7659 15.0124 8.577 15.1963 8.4826 15.4248 8.4826 15.6534 8.4826 15.8522 8.577 15.9913 8.7708 16.1503 8.9895 16.2348 9.3224 16.2348 9.7348 16.2348 10.52 15.9318 10.9871 15.4298 10.9871H15.4248Z",
  },
  {
    // Beeper ships no SVG anywhere on its site — only PNG favicons — so this
    // is the v44 potrace route against the official 512px asset, thresholded
    // to isolate the white B from its blue field. `hex` is the artwork's own
    // dominant colour, sampled (167328 px of #394ff5), not invented.
    // potrace emits `transform="translate(0,512) scale(0.1,-0.1)"`, and SVG
    // applies the RIGHTMOST transform first — scale, then translate. Getting
    // that backwards renders an empty box, which is exactly what the first
    // attempt did.
    id: "beeper",
    title: "Beeper",
    hex: "#394ff5",
    onDark: "#8fa1ff",
    fillRule: "evenodd",
    path: "M9.5156 5.2266C8.3203 5.4703 7.3453 6.3469 6.9516 7.5234 6.8391 7.8562 6.825 7.9687 6.825 8.5547 6.825 9.1406 6.8391 9.2531 6.9516 9.5859 7.0172 9.7922 7.1531 10.0969 7.2516 10.2609 7.4719 10.6406 7.9406 11.1469 8.2781 11.3672L8.5313 11.5359 8.5313 14.4187 8.5313 17.3016 11.2641 17.2875 13.9922 17.2734 14.3859 17.1375C15.4078 16.7813 16.1531 15.975 16.3875 14.9766 16.4859 14.5594 16.4578 13.8703 16.3266 13.4953 16.125 12.9094 15.6234 12.2953 15.0234 11.9016L14.7188 11.7 15.3 11.1141C15.8109 10.5891 15.9 10.4719 16.0969 10.0781 16.3547 9.5531 16.4531 9.1359 16.4531 8.5547 16.4531 7.9734 16.3547 7.5562 16.0969 7.0359 15.9141 6.6703 15.8063 6.5203 15.4734 6.1875 15.0281 5.7375 14.6484 5.4984 14.0719 5.3016L13.7109 5.1797 11.7656 5.1703C10.2891 5.1656 9.7453 5.1797 9.5156 5.2266ZM13.8938 6.1781C14.4234 6.375 14.8641 6.7359 15.1875 7.2234 15.4547 7.6359 15.5391 7.9547 15.5391 8.5547 15.5391 9.1406 15.4594 9.4547 15.2063 9.8578 15.1172 10.0031 14.175 10.9781 12.8859 12.2672 11.6906 13.4578 10.7063 14.4234 10.7016 14.4187 10.6922 14.4141 10.8375 13.6734 11.0156 12.7734 11.1984 11.8734 11.3438 11.1187 11.3438 11.1 11.3438 11.0812 11.0109 11.0625 10.6031 11.0625 10.0969 11.0625 9.7781 11.0391 9.5906 10.9922 8.475 10.7016 7.6875 9.6937 7.6875 8.5547 7.6875 7.4344 8.4328 6.4641 9.5391 6.1359 9.7922 6.0609 10.0172 6.0516 11.7188 6.0609 13.5516 6.0703 13.6266 6.075 13.8938 6.1781Z",
  },
  {
    // TRACED (2026-12-18): Codex's own mark, the cloud with a ">_" prompt, from the Codex desktop app's own icon
    // (/Applications/Codex.app/Contents/Resources/app.icns, 1024px). The cloud was isolated by flood-filling the
    // white ground from the corners, the prompt kept as holes, then potraced (the Beeper route). Before this, Codex
    // showed no mark at all in the chat's AI picker (owner, 2026-12-18). `hex` is the mark's area-weighted colour.
    id: "codex",
    title: "Codex",
    hex: "#6f84ff",
    onDark: "#8fa0ff",
    fillRule: "evenodd",
    path: "M9.903 0.044c-2.431 0.216-4.512 1.856-5.269 4.15l-0.113 0.345-0.279 0.093c-4.147 1.395-5.588 6.375-2.812 9.705 0.139 0.163 0.275 0.319 0.302 0.342 0.046 0.037 0.046 0.067 0.006 0.249-0.454 2.082 0.113 4.144 1.541 5.614 1.477 1.521 3.659 2.165 5.774 1.7l0.206-0.043 0.126 0.13c0.481 0.501 1.424 1.065 2.234 1.334 3.28 1.093 6.873-0.753 7.826-4.02 0.049-0.18 0.073-0.209 0.152-0.229 0.16-0.034 0.827-0.299 1.086-0.429 2.942-1.484 4.14-5.016 2.723-8.008-0.276-0.578-0.568-1.012-1.056-1.567l-0.13-0.146 0.043-0.203c0.718-3.293-1.225-6.454-4.472-7.277-0.843-0.213-2.008-0.236-2.749-0.05-0.312 0.076-0.289 0.083-0.491-0.103-1.239-1.135-2.995-1.733-4.648-1.587z m-2.085 8.138c0.312 0.116 0.474 0.315 0.903 1.095 0.202 0.372 0.468 0.857 0.591 1.076 0.886 1.61 0.889 1.73 0.076 3.094-0.933 1.574-1.112 1.863-1.235 1.986-0.618 0.617-1.644 0.245-1.707-0.618-0.023-0.328 0.044-0.491 0.561-1.407 0.728-1.285 0.751-1.338 0.678-1.538-0.023-0.066-0.306-0.601-0.628-1.185-0.322-0.584-0.601-1.122-0.621-1.195-0.242-0.873 0.548-1.62 1.382-1.308z m9.22 5.667c0.647 0.319 0.79 1.146 0.285 1.637-0.299 0.289-0.534 0.329-2.002 0.325-1.876-0.006-2.802-0.043-2.975-0.119-0.9-0.405-0.777-1.687 0.183-1.923 0.129-0.033 0.661-0.039 2.228-0.036l2.058 0.007 0.223 0.109z",
  },
  {
    // EXTRACTED (2026-12-11): the hash mark only, from slack.com's own nav logo SVG. Four colours tie at 25% area; #e3066a (the 2025 pink) is the only one above 3:1 on white.
    // https://a.slack-edge.com/1f40066/marketing/img/nav/logo.svg
    id: "slack",
    title: "Slack",
    hex: "#e3066a",
    onDark: "#ef74ac",
    path: "M5.06 15.174C5.06 16.572 3.931 17.693 2.542 17.693 1.152 17.693 0.015 16.564 0.015 15.174 0.015 13.785 1.144 12.656 2.533 12.656H5.051V15.174H5.06ZM6.315 15.175C6.315 13.777 7.444 12.656 8.834 12.656 10.223 12.656 11.352 13.785 11.352 15.175V21.474C11.352 22.871 10.223 23.992 8.834 23.992 7.444 23.992 6.315 22.871 6.315 21.474V15.175ZM8.842 5.045C7.444 5.045 6.324 3.916 6.324 2.526 6.324 1.137 7.453 0.008 8.842 0.008 10.231 0.008 11.36 1.137 11.36 2.526V5.045H8.842ZM8.843 6.322C10.241 6.322 11.361 7.451 11.361 8.84 11.361 10.229 10.232 11.359 8.843 11.359H2.518C1.121 11.359 0 10.229 0 8.84 0 7.451 1.129 6.322 2.518 6.322H8.843ZM18.942 8.84C18.942 7.443 20.072 6.322 21.461 6.322 22.85 6.322 23.979 7.451 23.979 8.84 23.979 10.23 22.85 11.359 21.461 11.359H18.942V8.84ZM17.686 8.844C17.686 10.242 16.557 11.362 15.167 11.362 13.778 11.362 12.649 10.233 12.649 8.844V2.528C12.649 1.13 13.778 0.01 15.167 0.01 16.557 0.01 17.686 1.13 17.686 2.528V8.844ZM15.157 18.954C16.555 18.954 17.675 20.084 17.675 21.473 17.675 22.862 16.546 23.991 15.157 23.991 13.768 23.991 12.639 22.862 12.639 21.473V18.954H15.157ZM15.157 17.693C13.76 17.693 12.639 16.564 12.639 15.174 12.639 13.785 13.768 12.656 15.157 12.656H21.482C22.879 12.656 24 13.785 24 15.174 24 16.564 22.871 17.693 21.482 17.693H15.157Z",
  },
  {
    // EXTRACTED (2026-12-11): the blossom from openai.com/favicon.svg, background rect and clip paths dropped. onDark is that file's own prefers-color-scheme: dark fill.
    // https://openai.com/favicon.svg
    id: "openai",
    title: "OpenAI",
    hex: "#000000",
    onDark: "#ffffff",
    path: "M9.205 8.765V6.505c0-0.19 0.071-0.333 0.238-0.428l4.543-2.616c0.619-0.357 1.356-0.523 2.117-0.523 2.854 0 4.662 2.212 4.662 4.567 0 0.166 0 0.356-0.024 0.547l-4.71-2.76c-0.285-0.166-0.57-0.166-0.856 0L9.205 8.765Zm10.608 8.801v-5.4c0-0.333-0.142-0.571-0.428-0.737L13.415 7.957l1.951-1.118c0.166-0.096 0.309-0.096 0.475 0l4.544 2.616c1.308 0.761 2.188 2.379 2.188 3.948 0 1.808-1.07 3.473-2.76 4.163v0Zm-12.011-4.757l-1.951-1.142c-0.166-0.095-0.238-0.238-0.238-0.428v-5.233c0-2.545 1.951-4.472 4.591-4.472 0.999 0 1.927 0.333 2.712 0.928L8.23 5.174c-0.285 0.166-0.428 0.404-0.428 0.737v6.898 0Zm4.198 2.426L9.205 13.665V10.335l2.795-1.57 2.795 1.57v3.33l-2.795 1.57Zm1.796 7.231c-0.999 0-1.927-0.333-2.712-0.928l4.686-2.712c0.285-0.166 0.428-0.404 0.428-0.737V11.191l1.974 1.142c0.167 0.095 0.238 0.238 0.238 0.428v5.233c0 2.545-1.974 4.472-4.614 4.472v0Zm-5.638-5.304L3.615 14.545c-1.308-0.761-2.188-2.378-2.188-3.948 0-1.832 1.094-3.473 2.783-4.163v5.424c0 0.333 0.142 0.57 0.428 0.737l5.947 3.449-1.951 1.118c-0.167 0.095-0.309 0.095-0.476 0Zm-0.261 3.901c-2.688 0-4.662-2.022-4.662-4.52 0-0.19 0.024-0.38 0.047-0.571l4.686 2.712c0.285 0.166 0.571 0.166 0.857 0l5.97-3.449v2.26c0 0.19-0.072 0.333-0.238 0.428l-4.543 2.616c-0.619 0.357-1.356 0.524-2.117 0.524Zm5.899 2.83c2.878 0 5.28-2.046 5.828-4.757 2.663-0.69 4.376-3.188 4.376-5.733 0-1.665-0.713-3.282-1.998-4.447 0.119-0.5 0.19-1 0.19-1.499 0-3.401-2.759-5.947-5.946-5.947-0.642 0-1.261 0.095-1.879 0.31-1.071-1.047-2.545-1.713-4.163-1.713-2.878 0-5.28 2.046-5.828 4.757-2.664 0.69-4.376 3.188-4.376 5.733 0 1.665 0.713 3.282 1.998 4.448-0.119 0.499-0.191 0.999-0.191 1.498 0 3.401 2.76 5.947 5.947 5.947 0.642 0 1.261-0.095 1.879-0.31 1.07 1.047 2.545 1.713 4.163 1.713Z",
  },
  {
    // EXTRACTED (2026-12-11): the current (FY26) Outlook app icon from microsoft.com's own M365 icon set, flattened in one colour: envelope + tile, with the O cut out. hex is a gradient stop stated in the file.
    // https://www.microsoft.com/content/dam/microsoft/bade/images/icons/en-us/m365-app-icons-fy26/Outlook-Icon-FY26.svg
    id: "outlook",
    title: "Microsoft Outlook",
    hex: "#1880e5",
    onDark: "#54a1ec",
    path: "M17.01 2.733l0 0 1.945 1.262 0.004 0.003 4.211 2.731c0.517 0.336 0.83 0.911 0.83 1.528v1.641l-0.001 0v9.515c0 2.181-1.767 3.948-3.948 3.948h-9.282c-0.021 0-0.042 0-0.064-0.001h-5.495c-1.434 0-2.689-0.764-3.38-1.908-1.029-0.111-1.83-0.982-1.83-2.041v-6c0-0.853 0.521-1.585 1.263-1.895v-3.233c0 0.025 0 0.05 0.001 0.075v-0.097c0-0.617 0.313-1.192 0.83-1.528l8.428-5.469c0.643-0.417 1.377-0.625 2.112-0.625 0.734 0 1.469 0.208 2.111 0.625 0 0 0 0 0 0zM2.164 16.486c0 0.349 0.046 0.671 0.139 0.965 0.128 0.438 0.352 0.817 0.671 1.138 0.535 0.537 1.218 0.805 2.05 0.805 0.854 0 1.551-0.276 2.091-0.829 0.263-0.27 0.463-0.582 0.598-0.935 0.153-0.371 0.229-0.791 0.229-1.258 0-0.436-0.068-0.829-0.203-1.179-0.131-0.364-0.33-0.683-0.596-0.958-0.521-0.54-1.196-0.809-2.026-0.809-0.878 0-1.588 0.282-2.13 0.845-0.32 0.332-0.545 0.725-0.677 1.178-0.097 0.315-0.146 0.661-0.146 1.037zM6.151 17.74c-0.278 0.311-0.644 0.467-1.1 0.467-0.442 0-0.805-0.16-1.088-0.478-0.177-0.202-0.298-0.448-0.365-0.739-0.037-0.175-0.056-0.366-0.056-0.572 0-0.192 0.017-0.371 0.05-0.536 0.065-0.302 0.189-0.56 0.371-0.772 0.283-0.332 0.657-0.498 1.12-0.498 0.45 0 0.81 0.16 1.08 0.482 0.119 0.142 0.212 0.309 0.278 0.502 0.079 0.244 0.118 0.526 0.118 0.846 0 0.308-0.04 0.578-0.121 0.813-0.068 0.186-0.164 0.347-0.287 0.485z",
  },
  {
    // EXTRACTED (2026-12-11): the swallow only, cut from freee.co.jp's own header logo SVG (the rest of that path is the wordmark); its eye and wing are holes.
    // https://www.freee.co.jp/static/1f4f72049d0c1690b533cb60cbe6468f/logo.svg
    id: "freee",
    title: "freee",
    hex: "#2864f0",
    onDark: "#739af5",
    fillRule: "evenodd",
    path: "M16.909 11.017a28.372 28.372 0 0 1-5.685-0.569A15.448 15.448 0 0 0 19.567 0L7.923 8.958c-0.65 0.502-0.821 0.33-1.44 0.33a3.728 3.728 0 0 0-2.58 1.036 1.095 1.095 0 0 1-0.689 0.414L2.401 10.941l1.549 0.34c1.235 0.271 1.516 0.473 2.196 1.355l8.751 11.364a12.861 12.861 0 0 0-3.069-9.332 8.355 8.355 0 0 0 2.708-0.471 4.055 4.055 0 0 1 1.787-0.298h4.64c0.062-0.311-0.055-0.404-0.513-0.466l-3.589-0.499c0.159-0.114 0.378-0.311 0.542-0.445a1.828 1.828 0 0 1 0.984-0.507 26.199 26.199 0 0 0 2.801-0.837c0.391-0.137 0.33-0.281 0.411-0.522a26.683 26.683 0 0 1-4.69 0.394ZM6.12 11.241a0.577 0.577 0 1 1 0.578-0.577 0.577 0.577 0 0 1-0.578 0.577ZM11.749 13.963A7.669 7.669 0 0 1 6.488 11.884c1.235-0.379 2.822-0.428 4.905-0.207a50.302 50.302 0 0 0 5.261 0.518 7.664 7.664 0 0 1-4.905 1.768Z",
  },
  {
    // EXTRACTED (2026-12-11): the heart's outline, the clipPath of lovable.dev/favicon.svg. hex is the gradient stop nearest the largest-area colour.
    // https://lovable.dev/favicon.svg
    id: "lovable",
    title: "Lovable",
    hex: "#fe7b02",
    onDark: "#fe7b02",
    path: "M7.281 0C11.192 0 14.363 3.179 14.363 7.1V9.799H16.719C20.631 9.799 23.801 12.978 23.801 16.9 23.801 20.821 20.631 24 16.719 24H0.199V7.1C0.199 3.179 3.37 0 7.281 0Z",
  },
  {
    // EXTRACTED (2026-12-11): the symbol (not the wordmark) from the inline logo in docusign.com's header: the tile and the D kept, their overlap left as a hole, since filling all three in one colour is a blob.
    // https://www.docusign.com/
    id: "docusign",
    title: "Docusign",
    hex: "#4c00ff",
    onDark: "#ad8aff",
    path: "M17.284 17.278V23.411c0 0.323-0.26 0.583-0.582 0.583H0.582c-0.322 0-0.582-0.26-0.582-0.583V7.304c0-0.322 0.26-0.582 0.582-0.582h6.121v9.974c0 0.322 0.26 0.582 0.582 0.582H17.284L17.284 17.278zM24 8.63c0 5.154-3.011 8.636-6.716 8.648V10.786c0-0.186-0.074-0.372-0.21-0.496l-3.37-3.37c-0.137-0.136-0.31-0.211-0.496-0.211H6.716V0.589c0-0.323 0.26-0.583 0.582-0.583h9.082C20.692-0.006 24 3.463 24 8.63z",
  },
  {
    // EXTRACTED (2026-12-11): composio.dev/favicon.svg, path verbatim.
    // https://composio.dev/favicon.svg
    id: "composio",
    title: "Composio",
    hex: "#31aaff",
    onDark: "#31aaff",
    path: "M11.551 1.777C11.551 0.503 12.852-0.348 14.018 0.139L14.073 0.163 14.074 0.164 21.324 3.513C21.961 3.799 22.359 4.435 22.36 5.125V7.961C22.36 8.996 21.478 9.814 20.449 9.734L12.238 9.121V14.888L20.447 14.275 20.544 14.27C21.53 14.246 22.359 15.042 22.354 16.041V18.878C22.354 19.573 21.944 20.199 21.32 20.49L21.318 20.49 14.074 23.833 14.075 23.833C12.893 24.38 11.551 23.518 11.551 22.221V19.517C11.497 19.538 11.44 19.552 11.381 19.557L7.374 19.845C7.039 19.869 6.754 19.604 6.754 19.268V16.293C6.754 16.178 6.788 16.07 6.848 15.979L3.551 16.225H3.55C2.523 16.298 1.64 15.483 1.64 14.453V9.556C1.64 8.521 2.522 7.703 3.552 7.784H3.552L6.776 8.024C6.762 7.975 6.754 7.922 6.754 7.868V4.735C6.754 4.277 7.163 3.928 7.615 4L11.43 4.611C11.472 4.617 11.512 4.629 11.551 4.644V1.777ZM20.501 14.96H20.5L12.238 15.577V19.162L21.667 17.191V16.039L21.666 15.981C21.637 15.381 21.112 14.912 20.501 14.96ZM6.621 8.702C6.679 8.792 6.713 8.899 6.713 9.013V15.102C6.713 15.172 6.699 15.24 6.676 15.303L11.551 14.939V9.07L6.621 8.702ZM12.238 8.432L20.5 9.049 20.501 9.049 20.56 9.052C21.164 9.067 21.673 8.578 21.673 7.961V6.769L12.238 4.797V8.432Z",
  },
]

// [id, simple-icons export, official hex, lightened variant for near-black surfaces]
const SPEC = [
  ["google", "siGoogle", "#4285f4", "#8ab4f8"],
  ["gmail", "siGmail", "#ea4335", "#ff7a6d"],
  ["googlecalendar", "siGooglecalendar", "#4285f4", "#8ab4f8"],
  ["googledrive", "siGoogledrive", "#4285f4", "#8ab4f8"],
  ["googlechat", "siGooglechat", "#34a853", "#5bd07c"],
  ["googlesheets", "siGooglesheets", "#34a853", "#5bd07c"],
  ["googledocs", "siGoogledocs", "#4285f4", "#8ab4f8"],
  ["claude", "siClaude", "#d97757", "#e89b80"],
  ["anthropic", "siAnthropic", "#191919", "#e6e0dc"],
  ["github", "siGithub", "#181717", "#e6e8eb"],
  ["notion", "siNotion", "#000000", "#e6e8eb"],
  ["linear", "siLinear", "#5e6ad2", "#9aa2ec"],
  ["git", "siGit", "#f03c2e", "#ff7a6d"],
  ["apple", "siApple", "#000000", "#e6e8eb"],
  // Paired with apple on the landing page's "runs on your computer" card —
  // that card shipped with an Apple mark alone, which read as macOS-only to
  // a Linux user standing right next to a .deb download button.
  ["linux", "siLinux", "#000000", "#e6e8eb"],
  ["lemonsqueezy", "siLemonsqueezy", "#ffc233", "#ffd977"],
  // Kimi Code's executor mark. In the dataset as `siKimi`, official hex pure
  // black like GitHub/Notion/Anthropic, so it needs the lightened variant or
  // it is invisible on this app's near-black surfaces.
  ["kimi", "siKimi", "#000000", "#e6e8eb"],
  // The landing site names the chat networks Beeper bridges and the tools MCP
  // reaches, and a named product with no mark reads as a gap. onDark is the
  // official hex lightened until it clears ~7.8:1 on the app ground, which is
  // the band every pair above already sits in; WhatsApp's green is bright
  // enough to need no lift at all.
  ["figma", "siFigma", "#f24e1e", "#f6815f"],
  ["vercel", "siVercel", "#000000", "#e6e8eb"],
  ["whatsapp", "siWhatsapp", "#25d366", "#25d366"],
  ["telegram", "siTelegram", "#26a5e4", "#37ace6"],
  ["signal", "siSignal", "#3b45fd", "#9399fe"],
  /* The rest of the networks Beeper bridges. These were assumed absent from the
     dataset and never actually looked up, which left them as grey monograms
     beside real logos and is what "the icons are not visible" turned out to
     mean. Check the dataset before assuming a mark does not exist. */
  ["discord", "siDiscord", "#5865f2", "#929bf7"],
  ["instagram", "siInstagram", "#ff0069", "#ff73ac"],
  ["messenger", "siMessenger", "#0866ff", "#68a2ff"],
  ["imessage", "siImessage", "#34da50", "#34da50"],
  ["googlemessages", "siGooglemessages", "#1a73e8", "#6ca5f0"],
  /* Connected tools rows that had shipped as lettermarks. Every LETTERMARK key
     in lib/os/connectors/brand-logos.tsx and every catalog slug was looked up
     against simple-icons 16.39.0 by slug and title; these are the hits. The
     misses (Slack, OpenAI/Codex, Outlook, OneDrive, Salesforce, Canva,
     Docusign, Lovable, freee, Attio, beehiiv, Plaid, ManyChat, GoHighLevel and
     the smaller vendors) stay lettermarks — never redraw one. */
  ["stripe", "siStripe", "#635bff", "#9d98ff"],
  ["airtable", "siAirtable", "#18bfff", "#18bfff"],
  ["jira", "siJira", "#0052cc", "#7aa5e4"],
  ["sentry", "siSentry", "#362d59", "#a5a1b4"],
  ["meta", "siMeta", "#0467df", "#6da7ec"],
  ["obsidian", "siObsidian", "#7c3aed", "#b691f5"],
  ["miro", "siMiro", "#050038", "#a3a1b5"],
  /* The Social media group on the Apps page (2026-12-23). LinkedIn is not in the dataset: it stays a lettermark. */
  ["facebook", "siFacebook", "#0866ff", "#68a2ff"],
  ["youtube", "siYoutube", "#ff0000", "#ff7070"],
  ["tiktok", "siTiktok", "#000000", "#e6e8eb"],
  ["reddit", "siReddit", "#ff4500", "#ff7a4a"],
  ["pinterest", "siPinterest", "#bd081c", "#f0808b"],
  ["x", "siX", "#000000", "#e6e8eb"],
  ["threads", "siThreads", "#000000", "#e6e8eb"],
]

// SPEC's `hex` and the dataset's own hex do two different jobs, and they were
// one field until they disagreed. `hex` is the flat fill the APP renders, which
// is a design choice; `brandHex` is what the vendor actually uses, which is a
// fact and is what the sprite's colour variant must carry. They are the same
// value for every mark but one, so the generator asserts it: a vendor rebrand,
// or a dataset correction, should fail here rather than quietly ship a stale
// colour on the marketing site.
const HEX_OVERRIDES = {
  // Tux's real yellow is unreadable on the app's near-black chrome, so the app
  // renders the mark flat black. The sprite's c-linux keeps the real yellow,
  // because a symbol whose whole contract is "the vendor's own colour" must
  // not answer with a design decision. Nothing on the site uses c-linux today;
  // whoever does will need a dark tile behind it.
  linux: "Tux yellow is unreadable on near-black; the app renders it flat.",
}

/* The marketing site is dark, and a brand whose real hex is black renders as a
   hole in it: GitHub, Notion, Vercel and Kimi all measured about 1.1:1 against
   the page ground, which is invisible rather than subtle. Every mark already
   carries an `onDark` lightening for the app's own dark chrome; this is what
   finally routes it to the sprite.

   The choice is computed, not curated: keep the vendor's real colour whenever
   it is legible, and fall back to the lightened variant only when it is not.
   WCAG's floor for a graphic is 3:1, and 3.5 is used here because these render
   at 15-20px where the floor is not enough. */
const DARK_GROUND = "#08090b"

function relLum(hex) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)))
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
}
function contrast(a, b) {
  const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const DARK_MIN = 3.5
function onDarkFill(id, brandHex, onDark) {
  if (contrast(brandHex, DARK_GROUND) >= DARK_MIN) return brandHex
  if (contrast(onDark, DARK_GROUND) < DARK_MIN) {
    throw new Error(
      `${id}: neither ${brandHex} (${contrast(brandHex, DARK_GROUND).toFixed(2)}:1) nor its ` +
        `onDark ${onDark} (${contrast(onDark, DARK_GROUND).toFixed(2)}:1) is legible on ${DARK_GROUND}. ` +
        `Lighten onDark until it clears ${DARK_MIN}:1.`
    )
  }
  return onDark
}

const brands = [
  ...SPEC.map(([id, key, hex, onDark]) => {
    const icon = si[key]
    if (!icon) throw new Error(`simple-icons has no export "${key}" — it may have been withdrawn.`)
    const brandHex = `#${icon.hex.toLowerCase()}`
    if (brandHex !== hex && !HEX_OVERRIDES[id]) {
      throw new Error(
        `${id}: SPEC says ${hex}, simple-icons says ${brandHex}. If the vendor ` +
          `rebranded, update SPEC. If the difference is deliberate, add ${id} to ` +
          `HEX_OVERRIDES with the reason.`
      )
    }
    return { id, title: icon.title, hex, brandHex, onDark, darkFill: onDarkFill(id, brandHex, onDark), path: icon.path }
  }),
  // A manual mark has no dataset entry to disagree with, so its one hex serves
  // both jobs.
  ...MANUAL_MARKS.map((m) => ({ ...m, brandHex: m.hex, darkFill: onDarkFill(m.id, m.hex, m.onDark) })),
]

// Beeper, Antigravity and Codex are potraced; Kiro and the 2026-12-11 connector marks
// are EXTRACTED from the vendors' own published SVGs. Collapsing that into "traced" is wrong and this string is the
// only place most readers will see it.
const GENERATED =
  "Generated: do not hand-edit the path data. Most marks come from the Simple Icons dataset (CC0-1.0), path and hex verbatim. The rest come from MANUAL_MARKS in scripts/generate-brand-icons.mjs, for products Simple Icons does not carry: Beeper and Antigravity potraced from the vendors' own hosted artwork, Codex from its own app icon; Kiro, Slack, OpenAI, Outlook, freee, Lovable, Docusign and Composio extracted from each vendor's own published SVG. Nothing here was drawn by hand or approximated."

const tsEntries = brands
  .map(
    (b) =>
      `  ${JSON.stringify(b.id)}: {\n` +
      `    title: ${JSON.stringify(b.title)},\n` +
      `    hex: ${JSON.stringify(b.hex)},\n` +
      `    onDark: ${JSON.stringify(b.onDark)},\n` +
      `    path: ${JSON.stringify(b.path)},\n` +
      // Only emitted for the marks that need it. Simple Icons authors its
      // paths for the SVG default (nonzero) with holes wound to suit, so
      // setting evenodd globally would change shapes that are already right.
      (b.fillRule ? `    fillRule: ${JSON.stringify(b.fillRule)},\n` : "") +
      `  },`
  )
  .join("\n")

writeFileSync(
  "lib/brand-icons.ts",
  `// ${GENERATED}
// Regenerate with scripts/generate-brand-icons.mjs.
//
// \`hex\` is each vendor's official brand colour; \`onDark\` is the lightened
// variant used on Alacrán's near-black surfaces, because several official marks
// (GitHub, Notion, Anthropic, Apple) are pure black and would be invisible.
//
// Slack and OpenAI were withdrawn from Simple Icons; their marks here are
// extracted from the vendors' own SVGs (see MANUAL_MARKS), never redrawn.

export type BrandIconData = {
  title: string
  hex: string
  onDark: string
  path: string
  /** Only set where a mark's holes need it — see the generator's MANUAL_MARKS. */
  fillRule?: "evenodd"
}

export const BRAND_ICONS = {
${tsEntries}
} as const satisfies Record<string, BrandIconData>

export type BrandId = keyof typeof BRAND_ICONS
`
)

// Two symbols per mark. `b-` inherits currentColor, which is what a mark in a
// line of text or on a tinted tile wants; `c-` bakes the vendor's own hex onto
// the path so a logo row reads as real products at a glance. The fill is a
// presentation attribute INSIDE the symbol, which beats a `fill` set on the
// <svg> at the use site, so `c-` stays coloured wherever it is placed.
//
// fill-rule has to be carried here too, or a mark whose holes depend on it
// renders solid on the landing page while looking right in the app — Kiro's
// eyes are exactly that shape.
const symbols = brands
  .map((b) => {
    const rule = b.fillRule ? ` fill-rule="${b.fillRule}"` : ""
    return (
      `<symbol id="b-${b.id}" viewBox="0 0 24 24"><title>${b.title}</title>` +
      `<path${rule} d="${b.path}"/></symbol>` +
      `<symbol id="c-${b.id}" viewBox="0 0 24 24"><title>${b.title}</title>` +
      `<path${rule} fill="${b.brandHex}" d="${b.path}"/></symbol>` +
      `<symbol id="d-${b.id}" viewBox="0 0 24 24"><title>${b.title}</title>` +
      `<path${rule} fill="${b.darkFill}" d="${b.path}"/></symbol>`
    )
  })
  .join("")

writeFileSync(
  "landing/brands.js",
  `/* ${GENERATED}
   Regenerate with scripts/generate-brand-icons.mjs.

   Injects one <svg> sprite of real product marks, in two variants:
     <svg class="bi"><use href="#b-gmail"/></svg>   monochrome, inherits currentColor
     <svg class="bi"><use href="#c-gmail"/></svg>   the vendor's own brand colour
     <svg class="bi"><use href="#d-gmail"/></svg>   the same, legible on a dark ground

   The d- variant keeps the real colour wherever it clears 3.5:1 on ${DARK_GROUND}
   and swaps to the mark's lightened onDark value only where it does not, which
   is why GitHub, Notion, Vercel and Kimi differ between c- and d- and nothing
   else does.

   Several of these marks are genuinely multi-coloured in reality; the dataset
   ships one path and one hex, so the colour variant is a flat brand fill and
   not a reproduction of the real geometry. That is the honest version and it
   is what a logo row wants.

   NOT here, and checked rather than assumed against every entry in the dataset:
   Slack and OpenAI (withdrawn at the vendors' request), plus Canva, Lovable,
   DocuSign, freee and LinkedIn (never carried). Searching for "Canva" hits
   Canvas and PlayCanvas, and "linked" hits nothing at all; both are different
   products or no product. Name these in prose; never redraw a trademarked
   mark. */
(function () {
  var SPRITE = '<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">${symbols}</svg>';
  function inject() {
    if (document.getElementById('brand-sprite')) return;
    var host = document.createElement('div');
    host.id = 'brand-sprite';
    host.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    host.innerHTML = SPRITE;
    document.body.insertBefore(host, document.body.firstChild);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inject);
  } else {
    inject();
  }
})();
`
)

console.log(`wrote lib/brand-icons.ts + landing/brands.js (${brands.length} marks)`)
