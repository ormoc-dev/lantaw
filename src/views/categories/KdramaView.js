import { CategoryView } from "../CategoryView.js?v=190";

export async function KdramaView(root) {
  return CategoryView(root, { categoryId: "kdrama" });
}
