// A single, unobtrusive caption in the scene. No controls or progress UI.
const root = document.getElementById("scene-caption");
const titleNode = document.getElementById("scene-caption-title");
const detailNode = document.getElementById("scene-caption-detail");

export function setSceneCaption(title = "", detail = "", position = "bottom") {
  if (!title) {
    root.classList.remove("is-visible");
    return;
  }
  root.dataset.position = position;
  titleNode.textContent = title;
  detailNode.textContent = detail;
  detailNode.hidden = !detail;
  root.classList.add("is-visible");
}
