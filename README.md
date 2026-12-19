# everything/can/be/pixelated

Unzip the folder and open `index.html` in a modern browser. The interface uses the supplied Junicode font locally.

- Upload an image using the file picker or drag and drop.
- Press **select region**, then click inside the part of the photograph you want to turn into a pixelated shape.
- The editor grows a connected region from the clicked point using nearby color similarity and image edges. It does not identify people, animals, objects, or any semantic category.
- Adjust pixel size, fill color, stroke color, and stroke width. Each color control has black, white, and a custom RGB color picker.
- Press **select another area** to replace the current selection.
- Download the result as a PNG.
- Open **examples&author** to view the second page; click the wordmark to return to the editor.

Region selection runs locally in the browser. It requires no model download, CDN, API, or internet connection. Because the method is color/edge based, it works best when the chosen area has a reasonably clear visual boundary from its surroundings.
