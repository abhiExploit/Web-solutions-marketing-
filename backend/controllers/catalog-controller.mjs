import { HttpError, notFound } from '../lib/http-error.mjs'
import { optionalQueryString, routeId } from '../lib/validation.mjs'

export function createCatalogController(store) {
  return {
    templates: async (req, res) => {
      const query = optionalQueryString(req.query.q, 'q').toLowerCase()
      const category = optionalQueryString(req.query.category, 'category', 40)
      const price = optionalQueryString(req.query.price, 'price', 10)
      if (price && !['all', 'free', 'premium'].includes(price)) {
        throw new HttpError(400, 'INVALID_INPUT', 'price must be all, free, or premium.')
      }
      const templates = (await store.read('templates')).filter((template) => {
        if (template.status !== 'Published') return false
        const matchesQuery = !query || `${template.name} ${template.category}`.toLowerCase().includes(query)
        const matchesCategory = !category || category === 'All' || template.category === category
        const matchesPrice = !price || price === 'all' || (price === 'free' ? !template.premium : template.premium)
        return matchesQuery && matchesCategory && matchesPrice
      })
      res.json(templates.map(({ ownerId, archiveFile, previewFile, ...template }) => template))
    },

    template: async (req, res) => {
      const id = routeId(req.params.id)
      const [template] = (await store.read('templates')).filter((item) => item.id === id && item.status === 'Published')
      if (!template) throw notFound('Template not found.')
      const { ownerId, archiveFile, previewFile, ...publicTemplate } = template
      res.json(publicTemplate)
    },

    freelancers: async (req, res) => {
      const query = optionalQueryString(req.query.q, 'q').toLowerCase()
      const freelancers = (await store.read('freelancers')).filter((freelancer) => {
        return !query || `${freelancer.name} ${freelancer.role} ${freelancer.skills.join(' ')}`.toLowerCase().includes(query)
      })
      res.json(freelancers)
    },

    freelancer: async (req, res) => {
      const id = routeId(req.params.id)
      const [freelancer] = (await store.read('freelancers')).filter((item) => item.id === id)
      if (!freelancer) throw notFound('Freelancer not found.')
      res.json(freelancer)
    },
  }
}
