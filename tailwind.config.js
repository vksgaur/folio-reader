// Builds tailwind.css from the classes used in index.html.
// GitHub rebuilds it automatically whenever index.html changes (.github/workflows/build-css.yml).
module.exports = {
  content: ['./index.html', './sites.js'],
  theme: { extend: {} },
  plugins: []
};
