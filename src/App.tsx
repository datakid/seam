export default function App() {
  location.replace(new URL('./seam/index.html', document.baseURI).href)
  return null
}

App()
