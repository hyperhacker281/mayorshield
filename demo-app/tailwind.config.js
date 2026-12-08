/** @type {import('tailwindcss').Config} */
// "Dopis a doručenka", beige variant (user, 14 Nov): warm letter paper on a soft beige desk,
// warm dark ink, one muted blue for the action, brick red only for "needs you today",
// receipt green for what is done. Low glare, all text ≥ 4.5:1.
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        desk: "#ede6d8",
        paper: "#faf6ee",
        ink: "#2e2a24",
        mute: "#665c4d",
        line: "#dcd2c0",
        rule: "#e9e1d2",
        pen: { DEFAULT: "#33507f", hover: "#294268", tint: "#e9e6e2" },
        stamp: { DEFAULT: "#a03826", tint: "#f5e3da" },
        slip: { DEFAULT: "#e6ecd6", ink: "#3b5622", edge: "#c2cfa4" },
        note: { DEFAULT: "#f2e3b0", ink: "#5e4a08" },
        // used by small shared parts (pills, labels)
        page: "#ede6d8",
        ok: { DEFAULT: "#3b5622", bg: "#e6ecd6", line: "#c2cfa4" },
        warn: { DEFAULT: "#7a4b00", bg: "#f5e7c4" },
        bad: { DEFAULT: "#a03826", bg: "#f5e3da", line: "#e5b7a8" },
        info: { DEFAULT: "#33507f", bg: "#e9e6e2" },
        vio: { DEFAULT: "#5e4a08", bg: "#f2e3b0" },
        // older scaffold pages
        mist: "#e8eef4",
        lake: "#2f6f8f",
        moss: "#3d6b4f",
        sand: "#f3efe6",
      },
      fontFamily: {
        sans: ['"Atkinson Hyperlegible"', "system-ui", "sans-serif"],
        display: ['"Atkinson Hyperlegible"', "system-ui", "sans-serif"],
      },
      maxWidth: { sheet: "760px" },
    },
  },
  plugins: [],
};
