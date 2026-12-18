import React from 'react';
import Gallery from '../features/gallery/Gallery.jsx';
import {usePreview} from './preview-store.jsx';
export default function GalleryPreview(){
 const {items,event}=usePreview();
 return <Gallery items={items} event={event} preview localPaging/>;
}
