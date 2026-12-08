// Wraps a view written for one village (it reads sim.* off a Village) into a world view: one instance per village,
// made when the village first shows up, so villages founded later are drawn without changing the view.
export function perVillage(View) {
  return class {
    constructor(scene, world, ...args) {
      this.world = world;
      this.make = (v) => new View(scene, v, ...args);
      this.views = new Map(); // village -> its view
    }
    update(...args) {
      for (const v of this.world.villages) {
        let view = this.views.get(v);
        if (!view) this.views.set(v, (view = this.make(v)));
        view.update(...args);
      }
    }
  };
}
