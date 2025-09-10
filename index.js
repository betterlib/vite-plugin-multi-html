import { resolve, relative } from "path";
import fs from "fs";

/**
 * Recursively find all HTML files in a directory.
 * @param {string} dir - The directory to search.
 * @returns {string[]} An array of absolute paths to HTML files.
 */
const findHtmlFilesRecursive = (dir) => {
  let results = [];
  try {
    const list = fs.readdirSync(dir);
    for (const file of list) {
      const filePath = resolve(dir, file);
      const stat = fs.statSync(filePath);
      if (stat && stat.isDirectory()) {
        results = results.concat(findHtmlFilesRecursive(filePath));
      } else if (filePath.endsWith(".html")) {
        results.push(filePath);
      }
    }
  } catch (e) {
    throw new Error(`[vite-plugin-multi-html] Error: ${e}`);
  }
  return results;
};

/**
 * Automatically finds HTML files for MPA builds and injects variables.
 * @param {object} options - The plugin options.
 * @param {Record<string, string>} [options.variables={}] - Key-value pairs of variables to inject into HTML.
 */
function createMultiHtmlPlugin(options = {}) {
  const { variables = {} } = options;
  let root = process.cwd();

  return {
    name: "vite-plugin-multi-html",
    enforce: "pre",

    config(config) {
      root = config.root ? resolve(process.cwd(), config.root) : process.cwd();

      try {
        const allHtmlFiles = findHtmlFilesRecursive(root);

        const htmlFiles = allHtmlFiles.reduce((acc, filePath) => {
          const relativePath = relative(root, filePath);
          const name = relativePath.slice(0, relativePath.lastIndexOf(".html"));

          acc[name] = filePath;
          return acc;
        }, {});

        if (Object.keys(htmlFiles).length > 0) {
          if (!config.build) config.build = {};
          if (!config.build.rollupOptions) config.build.rollupOptions = {};
          config.build.rollupOptions.input = {
            ...config.build.rollupOptions.input,
            ...htmlFiles,
          };
        }
      } catch (error) {
        console.warn(
          `[vite-plugin-multi-html] Could not read directory: ${root}. Ensure the 'root' option in vite.config.js is correct.`
        );
      }
    },

    // dev
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url === "/" ? "/index.html" : req.url;

        if (url && url.endsWith(".html")) {
          try {
            const filePath = resolve(root, url.slice(1));

            if (fs.existsSync(filePath)) {
              let html = fs.readFileSync(filePath, "utf-8");
              html = html.replace(/<%- (\w+) %>/g, (match, key) => {
                return String(variables[key] || "");
              });

              res.setHeader("Content-Type", "text/html");
              res.end(html);
              return;
            }
          } catch (e) {
            console.error(e);
          }
        }

        next(); // default
      });
    },

    // build
    transform(code, id) {
      if (id.endsWith(".html")) {
        const transformedHtml = code.replace(/<%- (\w+) %>/g, (match, key) => {
          return String(variables[key] || "");
        });
        return { code: transformedHtml, map: null };
      }
    },
  };
}

export { createMultiHtmlPlugin };
