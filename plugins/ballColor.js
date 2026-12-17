// Ball color: draws the ball with the color you pick, only on your screen. The room and the other
// players keep seeing the stadium's ball. Needs the client API 4 (app.setDiscColor).

// Set by the client part while it runs: applies the color picked in Settings.
let applyColor = null;

module.exports = function (API) {
  const { Plugin, VariableType } = API;
  Object.setPrototypeOf(this, Plugin.prototype);
  Plugin.call(this, "ballColor", false, {
    version: "1.0",
    author: "rainy",
    description: `Draws the ball with the color you pick, only on your screen.
Pick "none" to see the stadium's own ball color again.`,
  });

  this.defineVariable({
    name: "color",
    description: "Color of the ball (none: the stadium's color).",
    type: VariableType.Color,
    value: 0x8000ff,
  });

  // A change made in Settings → Plugins while in a room shows at once.
  this.onVariableValueChange = (addon, name, oldValue, value) => {
    if (addon === this && name === "color") applyColor?.(value);
  };
};

module.exports.client = function (app) {
  if (!(app.version >= 4)) {
    app.toast("ballColor needs a newer client.");
    return;
  }
  // -1 ("none" in the color picker) gives the ball its own color back.
  applyColor = (color = app.variables.color) => app.setDiscColor(0, color === -1 || color == null ? null : color);

  applyColor();
  // The colors given in a room are cleared when you leave it.
  app.on("roomJoined", () => applyColor());

  return () => {
    applyColor = null;
  };
};
