type Point<T> = { x: number; y: number; value: T };

export function clusterPoints<T>(points: Point<T>[], distance: number) {
  const groups: Array<Point<T>[]> = [];
  const cells = new Map<string, number[]>();
  for (const point of points) {
    const column = Math.floor(point.x / distance);
    const row = Math.floor(point.y / distance);
    let match: number | undefined;
    for (let x = column - 1; x <= column + 1 && match === undefined; x++) {
      for (let y = row - 1; y <= row + 1 && match === undefined; y++) {
        match = cells.get(`${x}:${y}`)?.find(index => {
          const anchor = groups[index]![0]!;
          return Math.hypot(anchor.x - point.x, anchor.y - point.y) < distance;
        });
      }
    }
    if (match !== undefined) {
      groups[match]!.push(point);
    } else {
      const key = `${column}:${row}`;
      const indices = cells.get(key) ?? [];
      indices.push(groups.length);
      cells.set(key, indices);
      groups.push([point]);
    }
  }
  return groups;
}
