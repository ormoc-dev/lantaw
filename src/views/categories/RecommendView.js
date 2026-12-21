import { CategoryView } from "../CategoryView.js?v=190";

export async function RecommendView(root) {
  return CategoryView(root, { categoryId: "recommend" });
}
