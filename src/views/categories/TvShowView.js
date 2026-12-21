import { CategoryView } from "../CategoryView.js?v=190";

export async function TvShowView(root) {
  return CategoryView(root, { categoryId: "tv-show" });
}
