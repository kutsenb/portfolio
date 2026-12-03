# 3D models

Files in this folder are shown in the rotatable viewer on the Projects page.

| File           | Project                                      |
| -------------- | -------------------------------------------- |
| `solar.glb.gz` | Solar Powered Floating Water Quality Monitor |

`solar.glb.gz` is the SolidWorks assembly saved as `.glb` and then zipped
with gzip, which makes it about five times smaller.

## Replacing or adding a model

1. Open the assembly in SolidWorks and check that no parts are missing.
2. **File > Save As**, choose the type **Extended Reality (\*.glb)**, and save
   it in this folder.
3. In `projects.html`, point `data-model` at the new file, for example
   `data-model="models/solar.glb"`. Then commit and push.

A plain `.glb` works as it is (zipping is optional). `.glb` keeps each part's
colour. An `.stl` also works, in one colour: when saving, tick the option to
save an assembly as a single file.

Anything in this folder is public and can be downloaded by visitors.

## Adding a viewer to another project

Put this inside the project's block in `projects.html`:

```html
<div class="cad-viewer" data-model="models/rover.glb" data-name="Remote controlled rover"></div>
```

If a model appears lying on its side, add `data-up="z"`.
