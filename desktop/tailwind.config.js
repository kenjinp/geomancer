const path = require("node:path");
const { nextui } = require("@nextui-org/react");

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    path.join(path.dirname(require.resolve("@nextui-org/theme")), "**/*.js"),
  ],
  theme: {
    extend: {},
  },
  darkMode: "class",
  plugins: [
    nextui({
      layout: {
        dividerWeight: "1px", // h-divider the default height applied to the divider component
        disabledOpacity: 0.5, // this value is applied as opacity-[value] when the component is disabled
        fontSize: {
          tiny: "0.75rem", // text-tiny
          small: "0.875rem", // text-small
          medium: "1rem", // text-medium
          large: "1.125rem", // text-large
        },
        lineHeight: {
          tiny: "1rem", // text-tiny
          small: "1.25rem", // text-small
          medium: "1.5rem", // text-medium
          large: "1.75rem", // text-large
        },
        radius: {
          small: "0px", // rounded-small
          medium: "2px", // rounded-medium
          large: "4px", // rounded-large
        },
        borderWidth: {
          small: "1px", // border-small
          medium: "2px", // border-medium (default)
          large: "3px", // border-large
        },
      },
      themes: {
        light: {},
        dark: {},
        "witch-bolt": {
          extend: "dark", // <- inherit default values from dark theme
          colors: {
            background: "#191820",
            foreground: "#F4EFE2",
            primary: {
              50: "#F5F4FF",
              100: "#E8E4F4",
              200: "#D5DAFF",
              300: "#B4B1FF",
              400: "#AAA4FF",
              500: "#8883E1",
              600: "#635FA6",
              700: "#484379",
              800: "#343153",
              900: "#242137",
              DEFAULT: "#AAA4FF",
              foreground: "#121116",
            },
            focus: "#EDF21A",
            // @ts-expect-error custom colour, not part of NextUI's ThemeColors
            dark: "#121116",
          },
          layout: {
            disabledOpacity: "0.3",
            radius: {
              small: "0px",
              medium: "2px",
              large: "2px",
            },
            borderWidth: {
              small: "1px",
              medium: "2px",
              large: "3px",
            },
          },
        },
      },
    }),
  ],
};
