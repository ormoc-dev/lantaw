import { CategoryView } from "../CategoryView.js?v=190";

export async function MoviesView(root) {
  return CategoryView(root, { categoryId: "movies" });
}
