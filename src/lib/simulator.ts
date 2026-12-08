import { pointAtDistance } from './geo';
import type { Fix, PreparedRoute } from './navEngine';

/** Gera posições falsas andando pela rota — útil para testar sem sair de casa. */
export class RouteSimulator {
  private route: PreparedRoute;
  along: number;
  speed: number;

  constructor(route: PreparedRoute, speed: number, startAlong = 0) {
    this.route = route;
    this.speed = speed;
    this.along = startAlong;
  }

  setRoute(route: PreparedRoute, along = 0) {
    this.route = route;
    this.along = along;
  }

  get finished() {
    return this.along >= this.route.total;
  }

  step(dtSeconds: number): Fix {
    this.along = Math.min(this.route.total, this.along + this.speed * dtSeconds);
    const { point, bearing } = pointAtDistance(this.route.coords, this.route.cum, this.along);
    return {
      lon: point[0],
      lat: point[1],
      accuracy: 5,
      course: bearing,
      speed: this.finished ? 0 : this.speed,
      timestamp: Date.now(),
    };
  }
}
