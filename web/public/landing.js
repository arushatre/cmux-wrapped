// The landing page's copy button.
const button = document.getElementById("copy"), command = document.getElementById("cmd");

button.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(command.textContent);
    button.textContent = "Copied";
  } catch {
    getSelection().selectAllChildren(command);
    button.textContent = "Press ⌘C";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 1800);
});
