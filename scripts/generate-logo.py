#!/usr/bin/env python3
"""HCC's code-native vector identity, with matching PNG/app-icon exports."""
from pathlib import Path
from PIL import Image, ImageDraw
root=Path(__file__).resolve().parent.parent
pine='#103C32';lime='#D5F478'
# Three stumps, two bails, a grounding line, and a single cricket-ball accent.
def mark(color,ball):
 return f'''<g fill="{color}">
  <rect x="280" y="300" width="172" height="38" rx="19"/>
  <rect x="476" y="300" width="172" height="38" rx="19"/>
  <rect x="300" y="360" width="48" height="330" rx="24"/>
  <rect x="440" y="360" width="48" height="330" rx="24"/>
  <rect x="580" y="360" width="48" height="330" rx="24"/>
  <rect x="230" y="724" width="564" height="32" rx="16"/>
 </g><circle cx="722" cy="264" r="64" fill="{ball}"/>
 <path d="M692 209 Q670 264 708 323 M717 202 Q694 259 733 327" fill="none" stroke="{pine}" stroke-width="6" stroke-linecap="round"/>'''
def svg(body,background=''):
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-labelledby="title"><title id="title">HCC — grounded in cricket</title>'+background+body+'</svg>\n'
(root/'HCC-Logo.svg').write_text(svg(mark(pine,lime)))
(root/'HCC-AppIcon.svg').write_text(svg(mark(lime,lime),f'<rect width="1024" height="1024" fill="{pine}"/>'))
(root/'HCC-Logo-Reversed.svg').write_text(svg(mark(lime,lime)))
# Render this same geometric design at 4× before exporting crisp small-size icons.
def raster(size,background,foreground):
 scale=4;im=Image.new('RGBA',(1024*scale,1024*scale),background);d=ImageDraw.Draw(im)
 def rect(box,r,fill):d.rounded_rectangle(tuple(n*scale for n in box),radius=r*scale,fill=fill)
 for box,r in [((280,300,452,338),19),((476,300,648,338),19),((300,360,348,690),24),((440,360,488,690),24),((580,360,628,690),24),((230,724,794,756),16)]:rect(box,r,foreground)
 d.ellipse((658*scale,200*scale,786*scale,328*scale),fill=lime)
 # Quadratic Béziers matching the vector ball seams.
 for a,b,c in [((692,209),(670,264),(708,323)),((717,202),(694,259),(733,327))]:
  points=[]
  for i in range(61):
   t=i/60;points.append(((1-t)**2*a[0]*scale+2*(1-t)*t*b[0]*scale+t*t*c[0]*scale,(1-t)**2*a[1]*scale+2*(1-t)*t*b[1]*scale+t*t*c[1]*scale))
  d.line(points,fill=pine,width=6*scale,joint='curve')
 return im.resize((size,size),Image.Resampling.LANCZOS)
raster(2048,(0,0,0,0),pine).save(root/'HCC-Logo.png')
icon=raster(1024,pine,lime).convert('RGB');icon.save(root/'HCC-AppIcon.png')
icon.save(root/'Boundary/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png')
assets=root/'Boundary/Resources/Assets.xcassets/HCCMark.imageset';assets.mkdir(exist_ok=True)
(assets/'HCCMark.svg').write_text(svg(mark(lime,lime)))
(assets/'Contents.json').write_text('{"images":[{"filename":"HCCMark.svg","idiom":"universal"}],"info":{"author":"xcode","version":1},"properties":{"preserves-vector-representation":true}}\n')
print('Created root SVG/PNG logo exports and the native app icon.')
