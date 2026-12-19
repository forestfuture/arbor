import { defineComponents } from "blume";

export default defineComponents({
  mdx: {
    DatabasePicker: "./components/DatabasePicker.astro",
  },
  layout: {
    Logo: "./components/HeaderLogo.astro",
    Search: "./components/HeaderSearch.astro",
    PageHeader: "./components/HomeHeader.astro",
  },
});
