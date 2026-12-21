import { CategoryView } from "../CategoryView.js?v=190";

export async function AnimeView(root) {
  return CategoryView(root, { categoryId: "anime" });
}
