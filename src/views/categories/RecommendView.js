import { CategoryView } from "../CategoryView.js?v=189";

export async function RecommendView(root) {
  return CategoryView(root, { categoryId: "recommend" });
}
